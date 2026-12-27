import { isDebugEnabled } from 'src/ts/debug'
import {
  getRecentHypaQueryChats,
  isHypaChat,
  selectHypaSummaries,
  wrapHypaMemoryPrompt,
} from '../../../../shared/hypaSelection.mjs'
import { chatCbsParser } from 'src/ts/parser/cbsParser'
import { type Chat, type character, getDatabase } from 'src/ts/storage/database.svelte'
import { cloneStoredValue } from 'src/ts/storage/cloneStoredValue'
import { overlayState } from 'src/ts/stores.svelte'
import type { ChatTokenizer } from 'src/ts/tokenizer'
import type { ModelPreset } from 'src/ts/preset/types'
import { compileModelPreset } from 'src/ts/preset/runtime/compilePreset'
import { createEntityId } from 'src/ts/id'
import type { OpenAIChat } from '../index.svelte'
import { resolveChatModelBinding } from '../request/modelPresetBinding'
import { embeddingProvider, type HypaModel } from './embeddingModels'
import { createClientHypaEmbedder } from './hypaSelectionEmbedder'
import { summarizedEnd, type SerializableHypaV3Data } from './hypav3Data'
import type { HypaV3Settings } from './hypav3Preset'
import { recoverHypaV3SummaryJobs } from './hypav3Recovery'
import { buildHypaSummaryPrompt, getCurrentHypaV3Preset, summarize, summarizeBatches } from './hypav3Summarize'

type HypaTokenizer = Pick<ChatTokenizer, 'getRevenantSpec' | 'tokenizeChat'>
export interface HypaV3Result {
  currentTokens: number
  chats: OpenAIChat[]
  error?: string
  memory?: SerializableHypaV3Data
  summaryPending?: boolean
  serverExecution?: Record<string, unknown> & { summaryRequests: { purpose: string; chatMemos: (string | null)[] }[] }
}
export interface HypaV3ExecutionOptions {
  preview?: boolean
  /** Placeholder used to pre-register main while server-side selection runs. */
  deferredMemoryPrompt?: string
  signal?: AbortSignal
}

const logPrefix = '[HypaV3]'
function getRemoteEmbeddingConfig(): { model: HypaModel; apiKey: string; customUrl?: string; customModel?: string } {
  const db = getDatabase()
  const model = db.hypaModel
  if (model === 'custom') {
    const { key, url, model: customModel } = db.hypaCustomSettings
    return { model, apiKey: key.trim(), customUrl: url.trim(), customModel: customModel.trim() || undefined }
  }
  return { model, apiKey: (embeddingProvider(model) === 'voyage' ? db.voyageApiKey : db.supaMemoryKey).trim() }
}

function getHypaSelectionSettings(settings: HypaV3Settings) {
  return {
    recentMemoryRatio: settings.recentMemoryRatio,
    similarMemoryRatio: settings.similarMemoryRatio,
    queryChatCount: settings.queryChatCount,
    summaryChunkSeparator: settings.summaryChunkSeparator,
    queryMode: settings.useExperimentalImpl ? ('paragraph' as const) : ('chat' as const),
  }
}

// Plugin providers and Claude batch requests stay on the client.
function getServerHypaSummaryProvider(
  options: HypaV3ExecutionOptions | undefined,
  room: Chat,
): ModelPreset | undefined {
  if (!options?.deferredMemoryPrompt) return undefined
  const binding = resolveChatModelBinding(room, 'memory')
  if (binding.kind !== 'modelPreset' || binding.preset.claudeBatching) return undefined
  return compileModelPreset(binding.preset).backend === 'plugin' ? undefined : binding.preset
}

function planServerHypaSelection(input: {
  deferredMemoryPrompt: string
  summaryProvider: ModelPreset
  tokenizer: HypaTokenizer
  settings: HypaV3Settings
  parse: (text: string) => string
  chats: OpenAIChat[]
  memory: SerializableHypaV3Data
  batches: OpenAIChat[][]
  startIdx: number
  currentTokens: number
  maxContextTokens: number
  availableMemoryTokens: number
  reservedMemoryTokens: number
}): HypaV3Result {
  const { tokenizer, settings, parse, chats, memory, batches } = input
  const summaryRequests = batches.map(batch => ({
    operationId: createEntityId(),
    chatMemos: batch.map(chat => chat.memo ?? null),
    prompt: buildHypaSummaryPrompt(batch, settings, parse),
    purpose: 'memory',
  }))
  const recentChats = getRecentHypaQueryChats(chats, settings.queryChatCount)
  if (usesSimilarityCorrection(settings, recentChats)) {
    summaryRequests.push({
      operationId: createEntityId(),
      chatMemos: [],
      purpose: 'query',
      prompt: buildHypaSummaryPrompt(recentChats, settings, parse),
    })
  }
  return {
    currentTokens: input.currentTokens,
    chats: [
      { role: 'system', content: input.deferredMemoryPrompt, memo: 'supaMemory' },
      ...chats.slice(input.startIdx),
    ],
    memory,
    serverExecution: {
      schemaVersion: 1,
      batchId: createEntityId(),
      expectedOperationIds: summaryRequests.map(request => request.operationId),
      summaryRequests,
      summaryProvider: structuredClone(input.summaryProvider),
      summaryDispatch: { maxConcurrent: settings.summarizationMaxConcurrent },
      embedding: getRemoteEmbeddingConfig(),
      tokenizer: tokenizer.getRevenantSpec(),
      settings: {
        ...getHypaSelectionSettings(settings),
        embeddingMaxConcurrent: settings.embeddingMaxConcurrent,
      },
      memory,
      chats: chats.map(chat => ({
        role: chat.role,
        content: chat.content,
        ...(chat.name ? { name: chat.name } : {}),
        ...(chat.memo ? { memo: chat.memo } : {}),
      })),
      startIdx: input.startIdx,
      currentTokens: input.currentTokens,
      maxContextTokens: input.maxContextTokens,
      availableMemoryTokens: input.availableMemoryTokens,
      memoryTokens: input.reservedMemoryTokens,
    },
  }
}

export async function hypaMemoryV3(
  chats: OpenAIChat[],
  currentTokens: number,
  maxContextTokens: number,
  room: Chat,
  char: character,
  tokenizer: HypaTokenizer,
  options?: HypaV3ExecutionOptions,
): Promise<HypaV3Result> {
  const settings = getCurrentHypaV3Preset(room).settings
  if (!options?.preview) await recoverHypaV3SummaryJobs(char, room)
  try {
    return await hypaMemoryV3Main(
      chats,
      currentTokens,
      maxContextTokens,
      room,
      char,
      tokenizer,
      // Preview uses saved summaries without remote similarity search.
      options?.preview ? { ...settings, recentMemoryRatio: 1, similarMemoryRatio: 0 } : settings,
      options,
    )
  } catch (error) {
    if (options?.signal?.aborted) throw error
    throw new Error(`${logPrefix} ${error instanceof Error ? error.message : error}`, { cause: error })
  }
}

function usesSimilarityCorrection(settings: HypaV3Settings, recentChats: OpenAIChat[]): boolean {
  return (
    !settings.useExperimentalImpl &&
    settings.enableSimilarityCorrection &&
    settings.similarMemoryRatio > 0 &&
    recentChats.length > 1
  )
}

async function hypaMemoryV3Main(
  chats: OpenAIChat[],
  currentTokens: number,
  maxContextTokens: number,
  room: Chat,
  char: character,
  tokenizer: HypaTokenizer,
  settings: HypaV3Settings,
  options?: HypaV3ExecutionOptions,
): Promise<HypaV3Result> {
  // Experimental mode reserves memory only when needed and queries by paragraph.
  const experimental = settings.useExperimentalImpl
  const data: SerializableHypaV3Data = room.hypaV3Data ? cloneStoredValue(room.hypaV3Data) : { summaries: [] }
  const fail = (message: string): HypaV3Result => ({
    currentTokens,
    chats,
    error: `${logPrefix} ${message}`,
    memory: data,
  })
  if (settings.recentMemoryRatio + settings.similarMemoryRatio > 1) {
    return fail('The sum of Recent Memory Ratio and Similar Memory Ratio is greater than 1.')
  }
  const memos = chats.map(chat => chat.memo ?? null)
  if (!settings.preserveOrphanedMemory) {
    const known = new Set(memos)
    data.summaries = data.summaries.filter(summary => summary.chatMemos.every(memo => known.has(memo)))
  }
  let startIdx = summarizedEnd(memos, data.summaries)
  for (const chat of chats.slice(0, startIdx)) currentTokens -= await tokenizer.tokenizeChat(chat)
  const emptyMemoryTokens = await tokenizer.tokenizeChat({
    role: 'system',
    content: wrapHypaMemoryPrompt(''),
  })
  const memoryTokens = Math.floor(maxContextTokens * settings.memoryTokensRatio)
  const idleTokens = experimental ? 0 : emptyMemoryTokens
  const idle = data.summaries.length === 0 && currentTokens + idleTokens <= maxContextTokens
  const reservedMemoryTokens = idle ? idleTokens : memoryTokens
  const availableMemoryTokens = idle ? 0 : memoryTokens - emptyMemoryTokens
  currentTokens += reservedMemoryTokens
  if (isDebugEnabled()) {
    console.debug(logPrefix, 'Starting index:', startIdx, '\nReserved memory tokens:', reservedMemoryTokens)
  }
  const summarizationMode = currentTokens > maxContextTokens
  const targetTokens = maxContextTokens * (1 - settings.extraSummarizationRatio)
  const summarizationBatches: OpenAIChat[][] = []
  let summaryPending = false
  while (summarizationMode && currentTokens > targetTokens) {
    if (chats.length - startIdx <= settings.queryChatCount) {
      if (currentTokens <= maxContextTokens) break
      return fail(
        `Cannot summarize further: input token count (${currentTokens}) exceeds max context size (${maxContextTokens}), but minimum ${settings.queryChatCount} messages required.`,
      )
    }
    const batchLimit = chats.length - settings.queryChatCount
    const windowEnd = Math.min(startIdx + settings.maxChatsPerSummary, batchLimit)
    const toSummarize: OpenAIChat[] = []
    let toSummarizeTokens = 0
    let index = startIdx
    while (experimental ? toSummarize.length < settings.maxChatsPerSummary && index < batchLimit : index < windowEnd) {
      const chat = chats[index++]
      toSummarizeTokens += await tokenizer.tokenizeChat(chat)
      if (isHypaChat(chat) && !(settings.doNotSummarizeUserMessage && chat.role === 'user')) toSummarize.push(chat)
    }
    if (currentTokens <= maxContextTokens && currentTokens - toSummarizeTokens < targetTokens) break
    if (toSummarize.length > 0) {
      if (options?.preview) summaryPending = true
      else summarizationBatches.push(toSummarize)
    }
    currentTokens -= toSummarizeTokens
    startIdx = index
  }
  const memoryChat = (content: string): OpenAIChat => ({ role: 'system', content, memo: 'supaMemory' })
  if (data.summaries.length === 0 && summarizationBatches.length === 0) {
    const rest = chats.slice(startIdx)
    return {
      currentTokens,
      summaryPending,
      chats: experimental && !summaryPending ? rest : [memoryChat(wrapHypaMemoryPrompt('')), ...rest],
      memory: data,
    }
  }
  const summaryProvider = getServerHypaSummaryProvider(options, room)
  if (summaryProvider) {
    return planServerHypaSelection({
      deferredMemoryPrompt: options.deferredMemoryPrompt,
      summaryProvider,
      tokenizer,
      settings,
      parse: chatCbsParser(char, room),
      chats,
      memory: data,
      batches: summarizationBatches,
      startIdx,
      currentTokens,
      maxContextTokens,
      availableMemoryTokens,
      reservedMemoryTokens,
    })
  }
  if (summarizationBatches.length > 0) {
    try {
      const texts = await summarizeBatches(summarizationBatches, settings, char, room)
      texts.forEach((text, i) => {
        const chatMemos = summarizationBatches[i].map(chat => chat.memo ?? null)
        data.summaries.push({ text, chatMemos, isImportant: false })
      })
      room.hypaV3Data = data
      await recoverHypaV3SummaryJobs(char, room)
    } catch (error) {
      if (isDebugEnabled()) console.debug(logPrefix, 'Summarization failed:', `\n${error}`)
      return fail(`Summarization failed: ${error}`)
    }
  }
  let querySummary: string | undefined
  const recentChats = getRecentHypaQueryChats(chats, settings.queryChatCount)
  if (usesSimilarityCorrection(settings, recentChats)) {
    try {
      querySummary = await summarize(recentChats, false, { target: { character: char, chat: room } })
    } catch (error) {
      return fail(`Summarization failed: ${error}`)
    }
  }
  let selection: Awaited<ReturnType<typeof selectHypaSummaries>>
  try {
    selection = await selectHypaSummaries(
      {
        settings: getHypaSelectionSettings(settings),
        chats,
        querySummary,
        availableMemoryTokens,
        currentTokens,
        memoryTokens: reservedMemoryTokens,
        maxContextTokens,
      },
      data.summaries,
      {
        tokenize: content => tokenizer.tokenizeChat({ role: 'system', content }),
        embedder: createClientHypaEmbedder(
          tokenizer.getRevenantSpec().tokenizer,
          settings.embeddingMaxConcurrent,
          queued => {
            overlayState.hypaV3Progress = { message: `${logPrefix} Similarity searching...`, queued }
          },
        ),
      },
    )
  } catch (error) {
    if (options?.signal?.aborted) throw error
    return fail(`Memory selection failed: ${error}`)
  } finally {
    overlayState.hypaV3Progress = null
  }
  data.metrics = selection.metrics
  return {
    summaryPending,
    currentTokens: selection.currentTokens,
    chats: [memoryChat(selection.memoryText), ...chats.slice(startIdx)],
    memory: data,
  }
}
