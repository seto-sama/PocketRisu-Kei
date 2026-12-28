import { stripThoughts } from '../../../../shared/thoughts.mjs'
import { getChatDatabase } from 'src/ts/storage/chatPromptState.svelte'
import { chatCbsParser } from 'src/ts/parser/cbsParser'
import { parseChatMLCore } from 'src/ts/parser/chatMLCore'
import { type Chat, type character, getCurrentCharacter } from 'src/ts/storage/database.svelte'
import { overlayState } from 'src/ts/stores.svelte'
import { compileModelPreset } from 'src/ts/preset/runtime/compilePreset'
import { createEntityId } from 'src/ts/id'
import { inlayTokenRegex } from 'src/ts/util/inlayTokens'
import { runConcurrently } from 'src/ts/util/runConcurrently'
import type { OpenAIChat } from '../index.svelte'
import { requestChatData } from '../request/request'
import { resolveChatModelBinding } from '../request/modelPresetBinding'
import { createRevenantOperation } from '../revenant'
import type { HypaV3Preset, HypaV3Settings } from './hypav3Preset'

export function getCurrentHypaV3Preset(chat?: Chat): HypaV3Preset {
  const db = getChatDatabase(chat)
  const preset = db.hypaV3Presets?.[db.hypaV3PresetId]
  if (!preset) throw new Error('Preset not found. Please select a valid preset.')
  return preset
}

export interface HypaV3SummarizeOptions {
  /** Defaults to the open chat. */
  target?: { character: character; chat: Chat }
  revenantTarget?: {
    characterId: string
    roomId: string
    batchId: string
    chatMemos: (string | null)[]
    dispatchPolicy?: { maxConcurrent: number }
    onJobCreated?: () => void
  }
  signal?: AbortSignal
  onRequestStatusActivate?: () => void
}

export function buildHypaSummaryPrompt(
  oaiMessages: OpenAIChat[],
  settings: HypaV3Settings,
  parse: (text: string) => string,
  isResummarize = false,
): OpenAIChat[] {
  const strMessages = oaiMessages
    .map(chat => `${chat.role}: ${chat.content.replace(inlayTokenRegex, '[Image]')}`)
    .join('\n')
  const custom = isResummarize ? settings.reSummarizationPrompt : settings.summarizationPrompt
  const summarizationPrompt = custom.trim()
    ? custom
    : isResummarize
      ? 'Re-summarize this summaries.'
      : '[Summarize the ongoing role story, It must also remove redundancy and unnecessary text and content from the output.]'
  return (
    parseChatMLCore(summarizationPrompt.replaceAll('{{slot}}', strMessages), parse) ?? [
      { role: 'user', content: strMessages },
      { role: 'system', content: summarizationPrompt },
    ]
  )
}

export async function summarize(
  oaiMessages: OpenAIChat[],
  isResummarize = false,
  options: HypaV3SummarizeOptions = {},
): Promise<string> {
  const { target, revenantTarget, signal, onRequestStatusActivate } = options
  const settings = getCurrentHypaV3Preset(target?.chat).settings
  const formated = buildHypaSummaryPrompt(
    oaiMessages,
    settings,
    chatCbsParser(target?.character, target?.chat),
    isResummarize,
  )
  const response = await requestChatData(
    {
      formated,
      bias: {},
      currentChar: target?.character ?? getCurrentCharacter(),
      currentChat: target?.chat,
      useStreaming: false,
      revenantOperationContext: revenantTarget
        ? createRevenantOperation({
            kind: 'hypav3-summary',
            characterId: revenantTarget.characterId,
            roomId: revenantTarget.roomId,
            batchId: revenantTarget.batchId,
            chatMemos: revenantTarget.chatMemos,
          })
        : undefined,
      revenantDispatchPolicy: revenantTarget?.dispatchPolicy,
      onRevenantJobCreated: revenantTarget?.onJobCreated,
      onRequestStatusActivate,
    },
    'memory',
    signal,
  )
  if (response.type === 'streaming') throw new Error('Unexpected response type')
  if (response.type === 'fail') throw new Error(response.result)
  if (!response.result || response.result.trim().length === 0) throw new Error('Empty summary returned')
  const result = stripThoughts(response.result).trim()
  if (result.length === 0) throw new Error('Empty summary after removing thoughts content')
  return result
}

function canUseDurableHypaDispatch(room: Chat): boolean {
  try {
    const binding = resolveChatModelBinding(room, 'memory')
    return binding.kind === 'modelPreset' && compileModelPreset(binding.preset).backend === 'http'
  } catch {
    return false
  }
}

/** Submits each job once the previous one is registered. The server limits how many run at a time. */
async function runDurably<T>(tasks: ((onRegistered: () => void) => Promise<T>)[]): Promise<T[]> {
  const running: Promise<T>[] = []
  for (const task of tasks) {
    await new Promise<void>(onRegistered => {
      const run = task(onRegistered)
      running.push(run)
      run.catch(() => {}).then(() => onRegistered())
    })
  }
  await Promise.allSettled(running)
  return Promise.all(running)
}

export async function summarizeBatches(
  batches: OpenAIChat[][],
  { summarizationMaxConcurrent: maxConcurrent }: HypaV3Settings,
  character: character,
  chat: Chat,
): Promise<string[]> {
  const batchId = createEntityId()
  const durable = canUseDurableHypaDispatch(chat)
  const tasks = batches.map(
    batch => (onRegistered?: () => void) =>
      summarize(batch, false, {
        target: { character, chat },
        revenantTarget: {
          characterId: character.chaId,
          roomId: chat.id,
          batchId,
          chatMemos: batch.map(message => message.memo ?? null),
          dispatchPolicy: durable ? { maxConcurrent } : undefined,
          onJobCreated: onRegistered,
        },
      }),
  )
  if (durable) return runDurably(tasks)
  try {
    return await runConcurrently(tasks, maxConcurrent, queued => {
      overlayState.hypaV3Progress = { message: '[HypaV3] Summarizing...', queued }
    })
  } finally {
    overlayState.hypaV3Progress = null
  }
}
