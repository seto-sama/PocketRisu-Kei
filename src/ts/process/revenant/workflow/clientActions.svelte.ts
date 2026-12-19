import { isDebugEnabled } from 'src/ts/debug'
import { getChatPage } from 'src/ts/storage/chatSelection.svelte'
import { createEntityId } from 'src/ts/id'
import { alertConfirm, alertError, alertInput, alertNormal, alertSelect } from '../../../alert.svelte'
import { runLuaRequest } from '../../luaRequest'
import { parseChatML } from '../../../parser/chatML'
import type { ModelPreset } from '../../../preset/types'
import type { Chat, character } from '../../../storage/database.svelte'
import { chooseConflictComparison, SaveConflictCancelledError } from '../../../storage/saveConflict.svelte'
import { presentSaveConflict } from '../../../gui/saveConflictPresentation'
import type { MergeConflict } from '../../../storage/patchRebase'
import { language } from '../../../../lang'
import { invalidateChatMessageRender, invalidateDisplay } from '../../../stores.svelte'
import { getUserIcon } from '../../../util'
import { processMultiCommand } from '../../command'
import { runPluginEditHandlers } from '../../scripts'
import { assetImageInlay } from '../../files/assetInlay'
import { requestModelPresetData } from '../../request/request'
import { collectStreamingText } from '../../request/shared'
import { LUA_AX_LLM_MODES, normalizeLuaLlmPrompt, type LuaAxLlmMode } from '../../luaLlmCore'
import { attachLuaLlmMultimodals } from '../../luaLlmMultimodal'
import { sayTTS } from '../../tts'
import { loadLuaLoreBooks } from '../../lorebook.svelte'
import { chatCbsParser } from '../../../parser/cbsParser'
import { rankBySimilarity } from '../../memory/similarity'
import { tokenize } from '../../../tokenizer'
import type { OpenAIChat } from '../../index.svelte'
import type { RevenantClientAction, RevenantWorkflow, RevenantWorkflowDependency } from '../types'
import { registerRevenantGenerationMetadata } from '../transport/client'
import { coordinateRevenantGeneration } from './coordinator'
import { claimRevenantWorkflowClientAction, resolveRevenantWorkflowClientAction } from './workflow'

const runningActions = new Set<string>()

// The workflow's room, which may no longer be the open chat.
function workflowChat(workflow: RevenantWorkflow, character: character): Chat | undefined {
  return character.chats.find(chat => chat.id === workflow.roomId)
}

function actionPayload(action: RevenantClientAction): Record<string, unknown> {
  return action.payload && typeof action.payload === 'object' ? action.payload : {}
}

function normalizedPrompt(value: unknown): OpenAIChat[] {
  if (Array.isArray(value)) return normalizeLuaLlmPrompt(value)
  const text = String(value ?? '')
  return parseChatML(text) || [{ role: 'user', content: text }]
}

async function executeProviderAction(
  workflow: RevenantWorkflow,
  stepKey: string,
  action: RevenantClientAction,
  character: character,
  signal?: AbortSignal,
): Promise<{ success: boolean; result: unknown }> {
  const payload = actionPayload(action)
  const currentChat = workflowChat(workflow, character)
  const preset = payload.modelPreset as ModelPreset | undefined
  if (!preset || typeof preset !== 'object') return { success: false, result: 'Error: Missing delegated model preset' }
  const prompt =
    action.kind === 'provider.simplellm'
      ? ([{ role: 'user', content: String(payload.prompt ?? '') }] satisfies OpenAIChat[])
      : normalizedPrompt(payload.prompt)
  if (payload.useMultimodal === true) await attachLuaLlmMultimodals(prompt)
  const options =
    payload.options && typeof payload.options === 'object' ? (payload.options as Record<string, unknown>) : {}
  const useStreaming = options.streaming === true
  if (action.kind === 'provider.main') {
    const chatId = String(options.chatId ?? '')
    if (!chatId) return { success: false, result: 'Missing delegated main generation id' }
    const generationMetadata = payload.generationMetadata
    if (generationMetadata && typeof generationMetadata === 'object') {
      registerRevenantGenerationMetadata(chatId, generationMetadata)
    }
    const coordinated = coordinateRevenantGeneration(lifecycle =>
      requestModelPresetData(
        {
          formated: prompt,
          bias: {},
          currentChar: character,
          currentChat,
          useStreaming: true,
          forceStreaming: true,
          noMultiGen: true,
          chatId,
          revenantWorkflowDependency: options.workflowDependency as RevenantWorkflowDependency,
          onRevenantJobCreated: lifecycle.onJobCreated,
          onRevenantJobRegistrationUnavailable: lifecycle.onJobRegistrationUnavailable,
          onRevenantProviderStarted: lifecycle.onProviderStarted,
          onRevenantTerminal: lifecycle.onTerminal,
          revenantClientAction: {
            workflowId: workflow.workflowId,
            parentStepKey: stepKey,
            actionId: action.actionId,
            executionId: createEntityId(),
            jobStepKey: 'model.main',
          },
        },
        preset,
        'model',
        signal ?? null,
      ),
    )
    const jobId = await coordinated.registered
    signal?.throwIfAborted()
    if (!jobId) {
      const response = await coordinated.result
      const detail =
        response.type === 'fail'
          ? response.result
          : 'Plugin provider completed without dispatching a durable model request'
      return { success: false, result: detail }
    }
    // Tool calls need the processed result even after durable registration.
    void coordinated.result
      .then(response => {
        if (response.type === 'streaming') return collectStreamingText(response.result)
      })
      .catch(error => {
        if (!signal?.aborted) console.warn('[Revenant] Detached plugin provider failed:', error)
      })
    return { success: true, result: { jobId } }
  }
  const delegatedMode = LUA_AX_LLM_MODES.includes(payload.mode as LuaAxLlmMode)
    ? (payload.mode as LuaAxLlmMode)
    : action.kind === 'provider.axllm'
      ? 'otherAx'
      : 'model'
  const response = await requestModelPresetData(
    {
      formated: prompt,
      bias: {},
      currentChar: character,
      currentChat,
      useStreaming,
      forceStreaming: useStreaming,
      noMultiGen: true,
      revenantClientAction: {
        workflowId: workflow.workflowId,
        parentStepKey: stepKey,
        actionId: action.actionId,
        executionId: createEntityId(),
      },
    },
    preset,
    delegatedMode,
    signal ?? null,
  )
  if (response.type === 'fail') return { success: false, result: `Error: ${response.result}` }
  if (response.type === 'streaming') return { success: true, result: await collectStreamingText(response.result) }
  if (response.type === 'multiline') return { success: false, result: response.result }
  return { success: true, result: response.result }
}

async function executeClientAction(
  workflow: RevenantWorkflow,
  stepKey: string,
  action: RevenantClientAction,
  character: character,
  signal?: AbortSignal,
): Promise<unknown> {
  const payload = actionPayload(action)
  if (action.kind.startsWith('provider.')) return executeProviderAction(workflow, stepKey, action, character, signal)
  switch (action.kind) {
    case 'ui.resolve-conflict': {
      const conflicts = payload.conflicts as MergeConflict[]
      try {
        return await chooseConflictComparison(
          {
            title: language.saveConflict.title,
            localLabel: language.saveConflict.generated,
            items: conflicts.map((conflict, index) => presentSaveConflict(conflict, index)),
          },
          signal,
        )
      } catch (error) {
        if (signal?.aborted || !(error instanceof SaveConflictCancelledError)) throw error
        return null
      }
    }
    case 'ui.input':
      return alertInput(
        String(payload.message ?? ''),
        undefined,
        typeof payload.defaultValue === 'string' ? payload.defaultValue : undefined,
      )
    case 'ui.select':
      return alertSelect(
        Array.isArray(payload.options) ? payload.options.map(String) : [],
        typeof payload.message === 'string' ? payload.message : undefined,
      )
    case 'ui.confirm':
      return alertConfirm(String(payload.message ?? ''))
    case 'ui.command':
      return processMultiCommand(String(payload.command ?? ''))
    case 'ui.effects': {
      const effects = Array.isArray(payload.effects) ? payload.effects : []
      const resultChat =
        payload.chat && typeof payload.chat === 'object' && Array.isArray((payload.chat as Chat).message)
          ? (structuredClone(payload.chat) as Chat)
          : undefined
      for (const rawEffect of effects) {
        const effect = rawEffect && typeof rawEffect === 'object' ? (rawEffect as Record<string, unknown>) : {}
        if (effect.kind === 'alert') {
          if (effect.level === 'error') alertError(effect.message)
          else alertNormal(String(effect.message ?? ''))
        } else if (effect.kind === 'reload.display') {
          invalidateDisplay()
        } else if (effect.kind === 'reload.chat') {
          invalidateChatMessageRender(Number.isInteger(effect.index) ? Number(effect.index) : getChatPage(character))
        } else if (effect.kind === 'log') {
          if (isDebugEnabled()) console.debug(effect.value)
        } else if (effect.kind === 'tts') {
          await sayTTS(character, String(effect.text ?? ''))
        } else if (effect.kind === 'notification') {
          try {
            const permission = await Notification.requestPermission()
            if (permission === 'granted') {
              const notification = new Notification('Risuai', {
                body: String(effect.text ?? ''),
              })
              notification.onclick = () => window.focus()
            }
          } catch {
            /* Notifications are best-effort foreground effects. */
          }
        }
        // chat.resend must wait for materialization before the observer starts the next workflow.
      }
      return resultChat ? { chat: resultChat } : true
    }
    case 'network.request':
      return runLuaRequest(String(payload.url ?? ''))
    case 'plugin.edit-output': {
      const text = String(payload.text ?? '')
      // A rejected action is never resolved, which would park the workflow in waiting_client.
      return runPluginEditHandlers('editoutput', text).catch(error => {
        console.error(error)
        return text
      })
    }
    case 'asset.character-image':
      return assetImageInlay(character.image)
    case 'asset.persona-image':
      return assetImageInlay(getUserIcon(workflowChat(workflow, character)))
    case 'utility.tokenize':
      return await tokenize(String(payload.text ?? ''))
    case 'utility.similarity':
    case 'utility.similarity-list': {
      const values = Array.isArray(payload.values) ? payload.values.map(String) : []
      const ranked = await rankBySimilarity(String(payload.source ?? ''), values)
      return action.kind === 'utility.similarity' ? ranked.join('§') : ranked
    }
    case 'utility.lua-load-lorebooks': {
      const chat = workflowChat(workflow, character)
      return JSON.stringify(await loadLuaLoreBooks(character, chat, payload.reserve, chatCbsParser(character, chat)))
    }
    default:
      throw new Error(`Unsupported Revenant client action: ${action.kind}`)
  }
}

function canExecuteClientAction(action: RevenantClientAction): boolean {
  if (action.kind.startsWith('provider.')) return true
  return (
    action.kind.startsWith('ui.') ||
    action.kind === 'network.request' ||
    action.kind.startsWith('utility.') ||
    action.kind.startsWith('asset.') ||
    action.kind === 'plugin.edit-output'
  )
}

export async function serviceRevenantClientActions(
  workflow: RevenantWorkflow,
  character: character,
  signal?: AbortSignal,
): Promise<boolean> {
  for (const step of workflow.steps) {
    if (step.status !== 'waiting_client') continue
    const action = step.metadata?.action as RevenantClientAction | undefined
    if (!action?.actionId || !action.kind || !canExecuteClientAction(action)) continue
    const key = `${workflow.workflowId}:${step.key}:${action.actionId}`
    if (runningActions.has(key)) return true
    const claim = await claimRevenantWorkflowClientAction(workflow.workflowId, step.key, action.actionId)
    if (!claim) return true
    runningActions.add(key)
    try {
      let result: unknown
      try {
        result = await executeClientAction(workflow, step.key, claim.action, character, signal)
      } catch (error) {
        if (signal?.aborted) throw error
        if (!claim.action.kind.startsWith('provider.')) throw error
        result = {
          success: false,
          result: `Error: ${error instanceof Error ? error.message : String(error)}`,
        }
      }
      // Main provider registration atomically completes dispatch alongside model.main creation.
      if (
        claim.action.kind !== 'provider.main' ||
        !(result && typeof result === 'object' && (result as { success?: unknown }).success === true)
      ) {
        await resolveRevenantWorkflowClientAction(workflow.workflowId, step.key, claim.action.actionId, result)
      }
      return true
    } finally {
      runningActions.delete(key)
    }
  }
  return false
}
