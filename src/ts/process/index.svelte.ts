import { isDebugEnabled } from 'src/ts/debug'
import { getChatPage } from 'src/ts/storage/chatSelection.svelte'
import { selectedFirstMessage } from 'src/ts/process/selectedFirstMessage'
import {
    type character,
    type MessageGenerationInfo,
    type Chat,
    type MessagePresetInfo,
    type Message,
    normalizeChat,
    initializeToggleValues,
    getToggleTemplate,
    getActiveBotPreset,
} from '../storage/database.svelte'
import { DBState, selIdState } from '../stores.svelte'
import { setMessageContent } from '../storage/messageContent'
import { ChatTokenizer, getModelPresetChatTokenizerConfig } from '../tokenizer'
import { selectActiveChatMessages } from '../chatContextTokens'
import { language } from '../../lang'
import { alertError } from '../alert.svelte'
import { parseChatML } from '../parser/chatML'
import { loadLoreBookV3Prompt } from './lorebook.svelte'
import { renderLorebookContent } from './lorebookPrompt'
import { getAuthorNoteDefaultText, getPersonaPrompt, parseToggleSyntax } from '../util'
import { prebuiltAssetCommand } from '../assetPromptList'
import { DETACH_STREAM } from './request/presetStreamPump'
import { requestChatData } from './request/request'
import { shouldSuppressGenerationErrorModal } from './generationErrorPresentation'
import { processScript, risuChatParser } from './scripts'
import { createEntityId } from 'src/ts/id'
import { runTrigger } from './triggers'
import type { additonalSysPrompt } from './triggerTypes'
import { getGenerationModelString, getModelPresetMetadata } from './models/modelString'
import { hasLuaEditRequestListener, runLuaEditTrigger } from './scriptings'
import {
    applyPromptPresetParams,
    resolveChatMaxContextTokens,
    resolveChatMaxResponseTokens,
    resolveChatModelBinding,
} from './request/modelPresetBinding'
import { hasMessagePayload } from './request/shared'
import {
    type RevenantChatWorkflowContext,
    type RevenantWorkflowDependency,
    type RevenantRerollSnapshot,
} from './revenant'
import { getComfyBridgeId } from './revenant/workflow/comfyBridgeId'
import {
    cancelRevenantGeneration,
    registerRevenantGenerationMetadata,
    setRevenantGenerationLocallyObserved,
    updateRevenantGenerationMetadata,
} from './revenant/transport'
import {
    configureRevenantGenerationChatRecovery,
    applyCancelledGenerationProjection,
    ensureGenerationMessageTarget,
    setGenerationMessageContent,
} from './revenant/recovery'
import {
    beginRevenantWorkflow,
    prepareRevenantHypaExecution,
    finishRevenantWorkflow,
    completeChatGenerationPreModelPlan,
    coordinateRevenantGeneration,
    createChatGenerationWorkflowPlan,
    createRevenantWorkflowUpdateWaiter,
    getRevenantWorkflow,
    RevenantWorkflowBusyError,
    type RevenantGenerationLifecycle,
    type RevenantWorkflowResumeContext,
    waitForRevenantHypaExecution,
} from './revenant/workflow'
import { serviceRevenantClientActions } from './revenant/workflow/clientActions.svelte'
import { observeRevenantServerImageActions } from './revenant/workflow/imageWorkflow'
import { observeRevenantWorkflowRequests } from './revenant/workflow/requestStatus'
import { createChatGenerationSession, type ChatGenerationSession } from './revenant/chatGeneration'
import { finishRevenantJobRequestStatus, registerRevenantRequestStatus } from './revenant/jobStatus'
import { hypaMemoryV3, type SerializableHypaV3Data } from './memory/hypav3'
import { getModuleRegexScripts, getModules, getModuleTriggers } from './modules'
import { LUA_AX_LLM_MODES } from './luaLlmCore'
import type { ModelModeExtended, RevenantProviderSnapshot } from './revenant/types'
import {
    createChatCommitSnapshot,
    fetchChatFromServer,
    getFetchedChatState,
    setChatServerEtag,
    withChatCommitQueue,
} from '../storage/chatStorage'
import {
    acknowledgeChatCommit,
    awaitChatGenerationCanonical,
    beginChatGenerationProjection,
    endChatGenerationProjection,
    markChatSyncApplied,
    prepareChatGenerationInput,
    resolveChatGenerationCanonical,
    type ChatCommitSnapshot,
} from '../storage/chatWorkingCopy'
import { compileModelPreset, type CompiledModelPreset } from '../preset/runtime/compilePreset'
import { compare } from 'fast-json-patch'
import { createOpenAiPromptCacheKey } from '../preset/cache/openaiPromptCacheKey'
import { pluginRuntime } from '../plugins/pluginRuntime'
import { preparePromptBlock, formatPromptSlots } from './promptBlocks'
import type { PromptItem } from './prompt'
import { prepareHistoryCards } from './promptHistory'
import { promptItemKind, promptItemName } from './promptLabels'
import { relinkPromptSources, type PromptSource } from './promptSources'
import { prepareLorebookPrompts } from './promptLorebooks'
import { buildChatPromptMessage } from './promptChatMessage'
import { clearRemovableUntilFits, trimOldestHistory } from './promptBudget'
import { createPromptAssembler } from './promptAssembler'

export { recoverRevenantGenerationsForChat } from './revenant/recovery'

export interface OpenAIChat {
    role: 'system' | 'user' | 'assistant' | 'function'
    content: string
    memo?: string
    responseId?: string
    name?: string
    removable?: boolean
    attr?: string[]
    multimodals?: MultiModal[]
    thoughts?: string[]
    cachePoint?: boolean
}

async function runChatOutputListeners(characterId: string, roomId: string, messageId: string) {
    if (pluginRuntime.chatOutput.size === 0) return

    const characterIndex = DBState.db.characters.findIndex(character => character?.chaId === characterId)
    const character = DBState.db.characters[characterIndex]
    const chatIndex = character?.chats.findIndex(chat => chat?.id === roomId) ?? -1
    const chat = character?.chats[chatIndex]
    if (!character || !chat) return

    const messageIndex = chat.message.findIndex(message => message?.chatId === messageId)
    const charSnapshot = $state.snapshot(character)
    const chatSnapshot = $state.snapshot(chat)
    for (const listener of pluginRuntime.chatOutput) {
        try {
            await listener({
                char: charSnapshot,
                chat: chatSnapshot,
                characterIndex,
                chatIndex,
                messageIndex,
            })
        } catch (error) {
            console.error('[Plugin] Chat output listener failed:', error)
        }
    }
}

function buildPromptInfo(char: character, chat: Chat): MessagePresetInfo {
    const promptToggles = parseToggleSyntax(getToggleTemplate(DBState.db, char, chat)).flatMap(toggle => {
        const raw = DBState.db.globalChatVariables[`toggle_${toggle.key}`]
        if (toggle.type === 'select') return [{ key: toggle.value, value: toggle.options[Number(raw)] ?? '' }]
        if (toggle.type === 'text' || toggle.type === 'textarea') return [{ key: toggle.value, value: raw ?? '' }]
        if (toggle.type === undefined && raw === '1') return [{ key: toggle.value, value: 'ON' }]
        return []
    })
    return { promptName: getActiveBotPreset()?.name ?? '', promptToggles }
}

function utilityBotTemplate(): PromptItem[] {
    return [
        { type: 'plain', text: '', role: 'system', type2: 'main' },
        { type: 'description' },
        { type: 'lorebook' },
        { type: 'chat', rangeStart: 0, rangeEnd: 'end' },
        { type: 'plain', text: '', role: 'system', type2: 'globalNote' },
        { type: 'postEverything' },
    ]
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))

async function applyWorkflowCanonicalChat(characterId: string, chatId: string) {
    awaitChatGenerationCanonical(characterId, chatId)
    const findLocal = () => {
        const character = DBState.db.characters.find(character => character?.chaId === characterId)
        const index = character?.chats.findIndex(chat => chat?.id === chatId) ?? -1
        return { character, index, chat: character?.chats[index] }
    }
    const canonicalChat = findLocal().chat ? await fetchChatFromServer(characterId, chatId) : null
    // The room may have been reloaded or removed while the canonical chat was fetched.
    const local = findLocal()
    const read = canonicalChat && getFetchedChatState(canonicalChat)
    if (local.chat && canonicalChat && read?.isCurrent()) {
        const appliedChat = normalizeChat(
            resolveChatGenerationCanonical(characterId, local.chat, canonicalChat, read.etag),
        )
        local.character.chats[local.index] = appliedChat
        markChatSyncApplied(appliedChat)
    } else if (local.chat && canonicalChat) {
        window.dispatchEvent(
            new CustomEvent('risu-sync-refresh-requested', {
                detail: { characterId, chatId, terminalCanonical: true },
            }),
        )
    } else {
        endChatGenerationProjection(characterId, chatId)
    }
}

function requestsResend(workflow: { steps: { key: string; metadata?: Record<string, unknown> }[] }) {
    const effects = workflow.steps.find(step => step.key === 'postprocess')?.metadata?.foregroundEffects
    return (
        Array.isArray(effects) &&
        effects.some(
            effect => effect && typeof effect === 'object' && (effect as { kind?: unknown }).kind === 'chat.resend',
        )
    )
}

export interface MultiModal {
    type: 'image' | 'video' | 'audio'
    base64: string
    height?: number
    width?: number
}

export const chatProcessState = $state({ busy: false, stage: 0 })
configureRevenantGenerationChatRecovery({
    isChatBusy: () => chatProcessState.busy,
})
export type { PromptSource } from './promptSources'
export let previewFormated: OpenAIChat[] = []
export let previewSummaryPending = false
export let previewSources: PromptSource[][] = []
export let previewBody: string = ''

export async function sendChat(
    chatProcessIndex = -1,
    arg: {
        chatAdditonalTokens?: number
        signal?: AbortSignal
        preview?: boolean
        previewPrompt?: boolean
        rerollSnapshot?: RevenantRerollSnapshot
        /** Preserve the original messages before reroll trims the prompt branch. */
        durableInputCommit?: ChatCommitSnapshot
        messageChatId?: string
        detachSignal?: AbortSignal
        onDetached?: () => void
        onWorkflowStarted?: (workflowId: string) => void
        onMainRequestResult?: (result: { toolExecuted: boolean }) => void
        suppressTts?: boolean
        generationTarget?: {
            characterId: string
            roomId: string
        }
    } = {},
): Promise<boolean> {
    chatProcessState.stage = 0
    const abortSignal = arg.signal ?? new AbortController().signal

    let selectedChar = -1
    let selectedChat = -1
    let currentChar: character
    let generationInfo: MessageGenerationInfo | undefined = undefined
    const rerollSnapshot = arg.rerollSnapshot
    let workflowSession: ChatGenerationSession
    let revenantMainDependency: RevenantWorkflowDependency | undefined
    let plannedHypaExecution: Record<string, unknown> | undefined
    let revenantMainBackend: 'http' | 'plugin' | 'echo' | undefined
    let revenantMainJobId: string | undefined
    let revenantMainRegistrationError: unknown
    let generationDetached = false

    function finishGenerationDetachment() {
        if (generationDetached) return
        generationDetached = true
        if (revenantMainJobId) {
            setRevenantGenerationLocallyObserved(revenantMainJobId, false)
        }
        chatProcessState.busy = false
        arg.onDetached?.()
    }

    const stageTimings = {
        stage1Start: 0,
        stage2Start: 0,
        stage1Duration: 0,
        stage2Duration: 0,
    }

    function runCurrentChatFunction(chat: Chat) {
        chat.message = chat.message.map(v => {
            setMessageContent(v, risuChatParser(v.data, { chara: currentChar, runVar: true }))
            return v
        })
        return chat
    }

    function reformatContent(data: string) {
        return data.trim()
    }

    function finishStreamingDisplay() {
        const character = DBState.db.characters?.[selectedChar]
        const chat = character?.chats?.[selectedChat]
        if (!chat?.isStreaming) {
            return
        }
        chat.isStreaming = false
    }

    function throwError(error: string) {
        if (abortSignal.aborted) return
        alertError(error)
    }

    async function failMainGeneration(message: string, options: { showError?: boolean; content?: string } = {}) {
        finishStreamingDisplay()
        if (options.showError ?? true) throwError(message)
        preserveFailedGenerationMessage(options.content ?? '')
        await workflowSession.setStep('model.main', 'failed')
        await workflowSession.finish('failed')
        return false
    }

    async function finishCancelledGeneration(content?: string): Promise<false> {
        finishStreamingDisplay()
        preserveFailedGenerationMessage(content)
        await workflowSession.finish('cancelled')
        chatProcessState.busy = false
        return false
    }

    async function waitForServerWorkflow(workflowId: string): Promise<boolean> {
        while (true) {
            const observerSignal = arg.detachSignal ? AbortSignal.any([abortSignal, arg.detachSignal]) : abortSignal
            const updateWaiter = createRevenantWorkflowUpdateWaiter(workflowId, observerSignal)
            if (arg.detachSignal?.aborted) {
                updateWaiter.cancel()
                finishGenerationDetachment()
                return false
            }
            if (abortSignal.aborted) {
                updateWaiter.cancel()
                awaitChatGenerationCanonical(nowChatroom.chaId, outgoingChat.id)
                await finishRevenantWorkflow(workflowId, 'cancelled').catch(() => {})
                workflowSession.clear()
                finishStreamingDisplay()
                chatProcessState.busy = false
                return false
            }
            try {
                const workflow = await getRevenantWorkflow(workflowId)
                observeRevenantServerImageActions(workflow)
                if (workflow.status === 'completed') {
                    updateWaiter.cancel()
                    // Step metadata is pre-merge; install the canonical body from chat storage.
                    await applyWorkflowCanonicalChat(nowChatroom.chaId, outgoingChat.id)
                    await runChatOutputListeners(nowChatroom.chaId, outgoingChat.id, messageChatId)
                    const shouldResend = requestsResend(workflow)
                    workflowSession.clear()
                    finishStreamingDisplay()
                    chatProcessState.busy = false
                    if (shouldResend) {
                        return await sendChat(chatProcessIndex, {
                            signal: abortSignal,
                            detachSignal: arg.detachSignal,
                            onDetached: arg.onDetached,
                            onWorkflowStarted: arg.onWorkflowStarted,
                            onMainRequestResult: arg.onMainRequestResult,
                            suppressTts: arg.suppressTts,
                            generationTarget: arg.generationTarget,
                        })
                    }
                    return true
                }
                if (workflow.status === 'cancelled' || workflow.status === 'failed') {
                    updateWaiter.cancel()
                    const failedStep = workflow.steps.find(step => step.status === 'failed')
                    const error = failedStep?.metadata?.error
                    if (
                        workflow.status === 'failed' &&
                        typeof error === 'string' &&
                        !shouldSuppressGenerationErrorModal(error)
                    )
                        throwError(error)
                    preserveFailedGenerationMessage()
                    awaitChatGenerationCanonical(nowChatroom.chaId, outgoingChat.id)
                    workflowSession.clear()
                    finishStreamingDisplay()
                    chatProcessState.busy = false
                    return false
                }
                if (workflow.steps.some(step => step.status === 'waiting_client')) {
                    await serviceRevenantClientActions(workflow, currentChar, abortSignal)
                }
            } catch (error) {
                if (abortSignal.aborted) continue
                console.warn('[Revenant] Failed to observe server workflow:', error)
            }
            await updateWaiter.promise
        }
    }

    const isDoing = chatProcessState.busy

    // A room target has its own lock, so another room's generation must not block it.
    if (isDoing && !arg.generationTarget) {
        if (chatProcessIndex === -1) {
            return false
        }
    }
    chatProcessState.busy = true

    selectedChar = arg.generationTarget
        ? DBState.db.characters.findIndex(character => character?.chaId === arg.generationTarget?.characterId)
        : selIdState.selId
    const nowChatroom = DBState.db.characters[selectedChar]
    if (!nowChatroom) {
        alertError('The generation character is no longer available.')
        chatProcessState.busy = false
        return false
    }
    selectedChat = arg.generationTarget
        ? nowChatroom.chats.findIndex(chat => chat?.id === arg.generationTarget?.roomId)
        : getChatPage(nowChatroom)
    const targetChat = nowChatroom.chats[selectedChat]
    if (!targetChat) {
        alertError('The generation chat is no longer available.')
        chatProcessState.busy = false
        return false
    }
    if (targetChat._placeholder) {
        alertError('Chat is still loading. Please wait a moment.')
        chatProcessState.busy = false
        return false
    }
    initializeToggleValues(DBState.db, nowChatroom, targetChat)
    targetChat.message = targetChat.message.map(v => {
        v.chatId = v.chatId ?? createEntityId()
        return v
    })

    const messageChatId = arg.messageChatId ?? createEntityId()
    const outgoingChat = nowChatroom.chats[selectedChat]
    workflowSession = createChatGenerationSession({ characterId: nowChatroom.chaId, roomId: outgoingChat.id })
    const durableInputCommit =
        arg.durableInputCommit ??
        createChatCommitSnapshot(nowChatroom.chaId, normalizeChat(structuredClone(outgoingChat)))
    const durableInputChat = normalizeChat(structuredClone(durableInputCommit.chat))
    if (durableInputChat.id !== outgoingChat.id) {
        alertError('Generation input does not belong to the target chat.')
        chatProcessState.busy = false
        return false
    }
    function preserveFailedGenerationMessage(content?: string) {
        const character = DBState.db.characters.find(item => item?.chaId === nowChatroom.chaId) ?? nowChatroom
        const chat = character.chats.find(item => item?.id === outgoingChat.id)
        if (!chat) return
        const generatedTarget = chat.message.find(message => message?.chatId === messageChatId)
        const rerollTarget = rerollSnapshot
            ? (chat.message.find(message => message?.chatId === rerollSnapshot.targetMessage.chatId) ??
              chat.message[rerollSnapshot.targetIndex])
            : undefined
        const targetMessage = generatedTarget ?? rerollTarget
        const preservedContent = content ?? generatedTarget?.data ?? ''
        applyCancelledGenerationProjection(chat, {
            messageChatId,
            content: preservedContent,
            targetMessage,
            rerollSnapshot,
        })
    }
    function ensureLiveGenerationTarget() {
        const character = DBState.db.characters.find(item => item?.chaId === nowChatroom.chaId)
        const chat = character?.chats.find(item => item?.id === outgoingChat.id)
        if (!character || !chat) return undefined
        const target = ensureGenerationMessageTarget(chat, {
            messageChatId,
            characterId: nowChatroom.chaId,
            generationInfo,
            promptInfo,
            rerollSnapshot,
        })
        return { character, chat, ...target }
    }
    const preview = arg.preview || arg.previewPrompt
    const hypaEnabled = !!((outgoingChat.supaMemory ?? nowChatroom.supaMemory) && DBState.db.hypaV3)
    const claimBinding = resolveChatModelBinding(outgoingChat, 'model')
    const generationModelMetadata = getModelPresetMetadata(
        claimBinding.kind === 'modelPreset' ? claimBinding.preset : undefined,
    )
    const usesOpenAIStyleTokenAccounting =
        generationModelMetadata.format === 'openai-compatible' || generationModelMetadata.format === 'openai-responses'
    const mergesAdjacentSystemPrompts =
        usesOpenAIStyleTokenAccounting ||
        generationModelMetadata.format === 'anthropic-messages' ||
        generationModelMetadata.format === 'amazon-bedrock'
    let compiledMainPreset: CompiledModelPreset | undefined
    if (!preview) {
        if (claimBinding.kind !== 'modelPreset') {
            alertError(language.modelPresetBindingMainUnset)
            chatProcessState.busy = false
            return false
        }
        try {
            const effectiveMainPreset = applyPromptPresetParams(claimBinding.preset, outgoingChat, 'model')
            compiledMainPreset = compileModelPreset(effectiveMainPreset, {
                jsonSchemaRequested: DBState.db.jsonSchemaEnabled,
            })
            revenantMainBackend = compiledMainPreset.backend
        } catch (error) {
            alertError(errorMessage(error))
            chatProcessState.busy = false
            return false
        }
    }
    const promptInfo = DBState.db.promptInfoInsideChat ? buildPromptInfo(nowChatroom, outgoingChat) : {}

    currentChar = nowChatroom
    const hasEditRequestLua = hasLuaEditRequestListener(currentChar)
    const deferredHypaMemoryPrompt =
        !preview && !hasEditRequestLua ? `__RISU_REVENANT_HYPA_${createEntityId()}__` : undefined

    let currentChat = runCurrentChatFunction(nowChatroom.chats[selectedChat])
    nowChatroom.chats[selectedChat] = currentChat
    const mainBinding = resolveChatModelBinding(currentChat, 'model')
    const tokenizerConfig = getModelPresetChatTokenizerConfig(
        mainBinding.kind === 'modelPreset' ? mainBinding.preset : undefined,
    )
    const tokenizer = new ChatTokenizer(
        arg.chatAdditonalTokens ?? tokenizerConfig.chatAdditionalTokens,
        tokenizerConfig.useName,
        tokenizerConfig.tokenizer,
    )
    const maxContextTokens = resolveChatMaxContextTokens(currentChat)
    const maxResponseTokens = resolveChatMaxResponseTokens(currentChat)

    chatProcessState.stage = 1
    stageTimings.stage1Start = Date.now()
    const userTemplate = structuredClone(DBState.db.promptTemplate)
    const promptCacheKey = await createOpenAiPromptCacheKey(outgoingChat.id, userTemplate)
    if (!userTemplate.some(card => card.type === 'postEverything')) {
        userTemplate.push({ type: 'postEverything' })
    }
    const template: PromptItem[] = currentChar.utilityBot ? utilityBotTemplate() : userTemplate

    const authorNoteText = currentChat.note || getAuthorNoteDefaultText()
    const authorNotePrompts: OpenAIChat[] = authorNoteText
        ? [{ role: 'system', content: risuChatParser(authorNoteText, { chara: currentChar }) }]
        : []
    const descriptionPrompt: OpenAIChat = {
        role: 'system',
        content: risuChatParser(currentChar.desc, { chara: currentChar }),
    }
    const personaPromptText = getPersonaPrompt()
    const personaPrompts: OpenAIChat[] = personaPromptText
        ? [{ role: 'system', content: risuChatParser(personaPromptText, { chara: currentChar }) }]
        : []
    const lore = prepareLorebookPrompts((await loadLoreBookV3Prompt()).actives, currentChar)
    if (isDebugEnabled()) {
        console.debug(lore.normal)
    }

    // Account for token-counting variance.
    let currentTokens = 50
    let supaMemoryCardUsed = false

    let hasCachePoint = false
    const convertPromptRole = {
        system: 'system',
        user: 'user',
        bot: 'assistant',
    } as const

    function prepareCard(card: PromptItem): () => OpenAIChat[] | null {
        switch (card.type) {
            case 'persona':
            case 'description':
            case 'authornote': {
                const parts =
                    card.type === 'persona'
                        ? personaPrompts
                        : card.type === 'authornote'
                          ? authorNotePrompts
                          : [...lore.beforeDescription, descriptionPrompt, ...lore.afterDescription]
                const messages = parts.map(chat => ({
                    ...chat,
                    role:
                        card.role && (card.type !== 'description' || chat === descriptionPrompt)
                            ? convertPromptRole[card.role]
                            : chat.role,
                    content: card.type === 'authornote' ? chat.content : lore.replacePosition(chat.content).text,
                }))
                if (!card.innerFormat) return () => messages
                const format = lore.injectInto(card.innerFormat, card.type)
                return formatPromptSlots(
                    messages,
                    format,
                    text => risuChatParser(text, { chara: currentChar }),
                    card.type === 'authornote' ? card.defaultText : '',
                )
            }
            case 'lorebook': {
                const messages = lore.normalPrompts.map((chat, i) =>
                    card.role && !lore.normal[i]?.hasRoleOverride
                        ? { ...chat, role: convertPromptRole[card.role] }
                        : chat,
                )
                return () => messages
            }
            case 'postEverything':
                return () => lore.postEverything
            case 'plain':
            case 'jailbreak': {
                const posType = card.type === 'plain' ? card.type2 : card.type
                const source = lore.injectInto(card.text, posType)
                const render = () => {
                    if (card.type === 'jailbreak' && !DBState.db.jailbreakToggle) return null
                    let content = source
                    if (card.type2 === 'globalNote') {
                        if (currentChar.replaceGlobalNote) {
                            content = lore
                                .injectInto(currentChar.replaceGlobalNote, posType)
                                .replaceAll('{{original}}', content)
                        }
                        if (currentChar.prebuiltAssetCommand && !card.text.includes('{{//@customimageinstruction}}')) {
                            content += prebuiltAssetCommand
                        }
                    }
                    return [
                        {
                            role: convertPromptRole[card.role],
                            content: risuChatParser(content, { chara: currentChar, role: card.role }),
                        },
                    ]
                }
                return card.type === 'jailbreak' || card.type2 === 'globalNote'
                    ? render
                    : preparePromptBlock(source, render)
            }
            case 'chatML':
                return preparePromptBlock(card.text, () => parseChatML(card.text) ?? [])
            default:
                return () => null
        }
    }

    const renderCards: ReturnType<typeof prepareCard>[] = []
    for (const card of template) {
        const render = prepareCard(card)
        renderCards.push(render)
        if (card.type === 'memory') supaMemoryCardUsed = true
        else if (card.type === 'cache') hasCachePoint = true
        else {
            for (const chat of render() ?? []) currentTokens += await tokenizer.tokenizeChat(chat)
        }
    }

    let chats: OpenAIChat[] = []
    const chatTokens: number[] = []
    function appendChat(chat: OpenAIChat, tokens: number) {
        if (!hypaEnabled) chatTokens.push(tokens)
        chats.push(chat)
        currentTokens += tokens
    }

    let msReseted = false
    const makeMs = (currentChat: Chat) => {
        const selected = selectActiveChatMessages(currentChat)
        msReseted = selected.startsAfterCutoff
        return selected.messages
    }

    let ms: Message[] = makeMs(currentChat)

    if (!msReseted && !currentChat.firstMessageDisabled) {
        const firstMsg = selectedFirstMessage(nowChatroom, currentChat.fmIndex)

        const chat: OpenAIChat = {
            role: 'assistant',
            content: await processScript(nowChatroom, risuChatParser(firstMsg, { chara: currentChar }), 'editprocess'),
        }

        appendChat(chat, await tokenizer.tokenizeChat(chat))
    }

    if (isDebugEnabled()) {
        console.debug('Prepared messages for token calculation:', ms)
    }

    let triggerAdditionalSysPrompt: additonalSysPrompt | undefined
    const triggerResult = await runTrigger(currentChar, 'start', { chat: currentChat })
    if (triggerResult) {
        currentChat = triggerResult.chat
        // Keep writes scoped to the submitted room if the user navigates while the trigger awaits.
        DBState.db.characters[selectedChar].chats[selectedChat] = normalizeChat(currentChat)
        ms = makeMs(currentChat)
        currentTokens += triggerResult.tokens
        triggerAdditionalSysPrompt = triggerResult.additonalSysPrompt
        if (triggerResult.stopSending) {
            await workflowSession.finish('cancelled')
            chatProcessState.busy = false
            return false
        }
    }

    for (const [index, msg] of ms.entries()) {
        const chat = await buildChatPromptMessage(msg, index, currentChar, !!generationModelMetadata.vision)
        appendChat(chat, await tokenizer.tokenizeChat(chat))
    }
    if (isDebugEnabled()) {
        console.debug(chats)
    }

    const depthBlocks = lore.depthPrompts.map(prompt => {
        const source = lore.resolvePosition(prompt.prompt)
        const render = preparePromptBlock(source, () => ({
            role: prompt.role,
            content: renderLorebookContent(source, currentChar),
        }))
        return { prompt, render }
    })
    for (const { render } of depthBlocks) {
        currentTokens += await tokenizer.tokenizeChat(render())
    }

    let summaryPending = false
    if (hypaEnabled) {
        stageTimings.stage1Duration = Date.now() - stageTimings.stage1Start
        chatProcessState.stage = 2
        stageTimings.stage2Start = Date.now()
        if (isDebugEnabled()) {
            console.debug("Current chat's hypaV3 Data: ", currentChat.hypaV3Data)
        }
        const sp = await hypaMemoryV3(chats, currentTokens, maxContextTokens, currentChat, nowChatroom, tokenizer, {
            preview,
            planServerExecution: !!compiledMainPreset,
            signal: abortSignal,
            deferredMemoryPrompt: deferredHypaMemoryPrompt,
        })
        if (!preview && sp.memory) {
            currentChat.hypaV3Data = sp.memory
            DBState.db.characters[selectedChar].chats[selectedChat].hypaV3Data = sp.memory
        }

        if (sp.error) {
            if (isDebugEnabled()) {
                console.debug(sp)
            }
            if (abortSignal.aborted) return finishCancelledGeneration()
            throwError(sp.error)
            await workflowSession.finish('failed')
            return false
        }
        summaryPending = !!sp.summaryPending
        plannedHypaExecution = sp.serverExecution
        chats = sp.chats
        currentTokens = sp.currentTokens
        if (sp.deferredRemoteSelection && deferredHypaMemoryPrompt) {
            revenantMainDependency = {
                kind: 'hypav3-selection',
                placeholder: deferredHypaMemoryPrompt,
            }
        }
        currentChat = DBState.db.characters[selectedChar].chats[selectedChat]
        if (isDebugEnabled()) {
            console.debug("[Expected to be updated] chat's HypaV3Data: ", currentChat.hypaV3Data)
        }
        stageTimings.stage2Duration = Date.now() - stageTimings.stage2Start
        if (!sp.deferredRemoteSelection) chatProcessState.stage = 1
    } else {
        stageTimings.stage1Duration = Date.now() - stageTimings.stage1Start
        const trimmed = trimOldestHistory(chats, chatTokens, currentTokens, maxContextTokens)
        if (!trimmed.fits) {
            throwError(language.errors.toomuchtoken + '\n\nRequired Tokens: ' + trimmed.tokens)
            await workflowSession.finish('failed')
            return false
        }
        chats = trimmed.chats
        currentTokens = trimmed.tokens
    }

    const biases: [string, number][] = DBState.db.bias.map(v => {
        return [
            risuChatParser(v[0].replaceAll('\\n', '\n').replaceAll('\\r', '\r').replaceAll('\\\\', '\\'), {
                chara: currentChar,
            }),
            v[1],
        ]
    })

    const memories: OpenAIChat[] = []

    const historyChats = chats
        .map(v => {
            if (v.memo !== 'supaMemory' && v.memo !== 'hypaMemory') {
                v.removable = true
            } else if (supaMemoryCardUsed) {
                memories.push(v)
                return {
                    role: 'system',
                    content: '',
                } as OpenAIChat
            } else {
                v.content = `<Previous Conversation>${v.content}</Previous Conversation>`
            }
            return v
        })
        .filter(hasMessagePayload)

    const lastTurn = historyChats.findLast(chat => chat.role === 'user' || chat.role === 'assistant')
    for (const { prompt: depthPrompt, render } of depthBlocks) {
        const chat = render()
        const depth = depthPrompt.pos === 'depth' ? depthPrompt.depth : historyChats.length - depthPrompt.depth
        historyChats.splice(depth, 0, chat)
    }

    const history = prepareHistoryCards(
        template,
        historyChats,
        lastTurn,
        DBState.db.promptSettings.sendChatAsSystem,
        triggerAdditionalSysPrompt,
    )
    const lastPost = template.findLastIndex(card => card.type === 'postEverything')

    const assembler = createPromptAssembler({
        mergeAdjacentSystem: mergesAdjacentSystemPrompts,
        trackSources: !!arg.preview,
    })

    for (const [cardIndex, card] of template.entries()) {
        const source = arg.preview ? { name: promptItemName(card), kind: promptItemKind(card) } : undefined
        if (card.type === 'memory') {
            const pmt = structuredClone(memories)
            for (const chat of pmt) {
                if (card.role) chat.role = convertPromptRole[card.role]
                if (card.innerFormat) {
                    chat.content = risuChatParser(card.innerFormat, { chara: currentChar }).replace(
                        '{{slot}}',
                        chat.content,
                    )
                }
            }
            assembler.push(pmt, source)
            continue
        }
        if (card.type === 'cache') {
            assembler.markCachePoints(card.depth, chat => card.role === 'all' || chat.role === card.role)
            continue
        }
        const prompts = card.type === 'chat' ? history.cards.get(card) : renderCards[cardIndex]()
        if (!prompts || (!prompts.length && card.type === 'chat')) continue
        assembler.push(prompts, source)
        if (cardIndex === lastPost) assembler.push(history.tail, source)
        if (card.type === 'chat' && DBState.db.automaticCachePoint && !hasCachePoint) {
            assembler.markCachePoints(3, chat => chat.role === 'user')
        }
    }

    let formated = assembler.messages
    for (const chat of formated) chat.content = chat.content.trim()
    const promptSources = assembler.sources

    const assembled = arg.preview ? [...formated] : []
    formated = await runLuaEditTrigger(currentChar, 'editRequest', formated)
    if (promptSources) relinkPromptSources(assembled, formated, promptSources)

    let inputTokens = 0
    for (const chat of formated) {
        inputTokens += await tokenizer.tokenizeChat(chat)
    }
    const budget = await clearRemovableUntilFits(formated, inputTokens, maxContextTokens, chat =>
        tokenizer.tokenizeChat(chat),
    )
    if (!budget.fits) {
        throwError(language.errors.toomuchtoken + '\n\nAt token rechecking. Required Tokens: ' + budget.tokens)
        await workflowSession.finish('failed')
        return false
    }
    formated = budget.prompt
    inputTokens = budget.tokens

    const generationModel = getGenerationModelString()

    generationInfo = {
        model: generationModel,
        generationId: messageChatId,
        inputTokens: inputTokens,
        // outputTokens retains its historical meaning: the configured response limit.
        outputTokens: maxResponseTokens,
        maxContext: maxContextTokens,
        stageTiming: {
            stage1: stageTimings.stage1Duration,
            stage2: stageTimings.stage2Duration,
            stage3: 0,
            stage4: 0,
        },
    }

    if (!revenantMainDependency) chatProcessState.stage = 3
    if (arg.preview) {
        previewSummaryPending = summaryPending
        previewFormated = formated
        previewSources = formated.map(chat => promptSources?.get(chat) ?? [])
        return true
    }

    if (!arg.previewPrompt && compiledMainPreset) {
        try {
            if (!outgoingChat.id) {
                throw new Error('Cannot start generation because the chat has no id.')
            }
            const mainProvider = {
                backend: compiledMainPreset.backend,
                modelPreset: structuredClone(compiledMainPreset.sourcePreset),
            }
            const providerSnapshots = new Map<string, RevenantProviderSnapshot>([
                [compiledMainPreset.sourcePreset.id, mainProvider],
            ])
            const snapshotProvider = (mode: ModelModeExtended, moduleId?: string) => {
                const binding = resolveChatModelBinding(currentChat, mode, moduleId)
                if (binding.kind !== 'modelPreset') return undefined
                const existing = providerSnapshots.get(binding.preset.id)
                if (existing) return existing
                const compiled = compileModelPreset(binding.preset, {
                    jsonSchemaRequested: false,
                })
                const provider = {
                    backend: compiled.backend,
                    modelPreset: structuredClone(compiled.sourcePreset),
                }
                providerSnapshots.set(binding.preset.id, provider)
                return provider
            }
            const moduleTriggers = getModuleTriggers(currentChar, currentChat)
            const moduleProviders: Record<string, RevenantProviderSnapshot> = Object.create(null)
            for (const moduleId of new Set(
                moduleTriggers.map(trigger => trigger.moduleId).filter((id): id is string => !!id),
            )) {
                if (!DBState.db.moduleModelBindings?.[moduleId]) continue
                const provider = snapshotProvider('model', moduleId)
                if (provider) moduleProviders[moduleId] = provider
            }
            const resumeContext: RevenantWorkflowResumeContext = {
                version: 1,
                chatProcessIndex,
                messageChatId,
                rerollSnapshot,
            }
            const plan = completeChatGenerationPreModelPlan(
                createChatGenerationWorkflowPlan({
                    resumeContext,
                    hypaEnabled,
                    // Keep dispatch on the page that built this prompt; plugin requests register through the shared transport.
                    pluginProvider: false,
                }),
                !!plannedHypaExecution,
            )
            const workflow = await withChatCommitQueue(nowChatroom.chaId, outgoingChat.id, async () => {
                currentChat = DBState.db.characters[selectedChar].chats[selectedChat]
                const postprocessChat = structuredClone(currentChat)
                const preparedInputChat = prepareChatGenerationInput(durableInputChat, postprocessChat, {
                    messageChatId,
                    rerollSnapshot,
                })
                const inputCommit = createChatCommitSnapshot(nowChatroom.chaId, preparedInputChat)
                ensureGenerationMessageTarget(postprocessChat, {
                    messageChatId,
                    characterId: currentChar.chaId,
                    generationInfo,
                    promptInfo,
                    rerollSnapshot,
                })
                const { chats: _postprocessChats, ...postprocessCharacterState } = nowChatroom
                const postprocessCharacter = structuredClone(postprocessCharacterState)
                const workflowContext: RevenantChatWorkflowContext = {
                    schemaVersion: 1,
                    kind: 'chat-generation',
                    inputCommit: {
                        schemaVersion: 1,
                        chat: inputCommit.chat,
                        changes: inputCommit.changes,
                    },
                    comfyBridgeId: getComfyBridgeId(),
                    resume: {
                        schemaVersion: 1,
                        chatProcessIndex,
                        messageChatId,
                        rerollSnapshot,
                    },
                    postprocess: {
                        schemaVersion: 1,
                        messageChatId,
                        rerollSnapshot,
                        providerBackend: mainProvider.backend,
                        modelPreset: mainProvider.modelPreset,
                        auxProviders: Object.fromEntries(LUA_AX_LLM_MODES.map(mode => [mode, snapshotProvider(mode)])),
                        moduleProviders,
                        character: postprocessCharacter,
                        chatPatch: compare(
                            inputCommit.chat,
                            postprocessChat,
                        ) as RevenantChatWorkflowContext['postprocess']['chatPatch'],
                        database: {
                            presetRegex: structuredClone(DBState.db.presetRegex ?? []),
                            templateDefaultVariables: DBState.db.templateDefaultVariables ?? '',
                            globalChatVariables: structuredClone(DBState.db.globalChatVariables ?? {}),
                            username: DBState.db.username ?? 'User',
                            userIcon: DBState.db.userIcon ?? '',
                            personaPrompt: DBState.db.personaPrompt ?? '',
                            selectedPersona: DBState.db.selectedPersona ?? 0,
                            showPersonaInSidebar: DBState.db.showPersonaInSidebar,
                            personas: structuredClone(DBState.db.personas ?? []),
                            notification: DBState.db.notification ?? false,
                            ttsEnabled: DBState.db.ttsEnabled ?? false,
                            ttsAutoSpeech: !arg.suppressTts && (DBState.db.ttsAutoSpeech ?? false),
                        },
                        modules: structuredClone(getModules(currentChar, currentChat)),
                        moduleRegexScripts: structuredClone(getModuleRegexScripts(currentChar, currentChat)),
                        moduleTriggers: structuredClone(moduleTriggers),
                        pluginEditOutput: pluginRuntime.editoutput.size > 0,
                    },
                }
                beginChatGenerationProjection(nowChatroom.chaId, postprocessChat, {
                    messageChatId,
                    rerollSnapshot,
                })
                const workflow = await beginRevenantWorkflow({
                    characterId: nowChatroom.chaId,
                    roomId: outgoingChat.id,
                    context: workflowContext,
                    plan,
                })
                const committedInputEtag = workflow.steps.find(
                    step => step.key === 'input.commit' && step.status === 'completed',
                )?.metadata?.etag
                if (typeof committedInputEtag === 'string') {
                    setChatServerEtag(nowChatroom.chaId, outgoingChat.id, committedInputEtag)
                    acknowledgeChatCommit(inputCommit, committedInputEtag)
                }
                return workflow
            })
            workflowSession.adopt(workflow.workflowId)
            observeRevenantWorkflowRequests(
                workflow.workflowId,
                arg.detachSignal ? AbortSignal.any([abortSignal, arg.detachSignal]) : abortSignal,
            )
            arg.onWorkflowStarted?.(workflow.workflowId)
        } catch (error) {
            endChatGenerationProjection(nowChatroom.chaId, outgoingChat.id)
            alertError(
                error instanceof RevenantWorkflowBusyError
                    ? error.retryAfterMs === undefined
                        ? language.errors.generationWorkflowBusy
                        : language.errors.generationSetupInterrupted.replace(
                              '{{seconds}}',
                              String(Math.max(1, Math.ceil(error.retryAfterMs / 1000))),
                          )
                    : errorMessage(error),
            )
            chatProcessState.busy = false
            return false
        }
    }

    if (!arg.previewPrompt) {
        const generationChat = DBState.db.characters[selectedChar].chats[selectedChat]
        ensureGenerationMessageTarget(generationChat, {
            messageChatId,
            characterId: currentChar.chaId,
            generationInfo,
            promptInfo,
            rerollSnapshot,
        })

        generationChat.isStreaming = true
    }

    registerRevenantGenerationMetadata(messageChatId, {
        generationInfo,
        promptInfo,
        rerollSnapshot,
    })

    const requestMainGeneration = (lifecycle: RevenantGenerationLifecycle = {}) =>
        requestChatData(
            {
                formated: formated,
                promptCacheKey,
                biasString: biases,
                currentChar: currentChar,
                useStreaming: true,
                bias: {},
                chatId: messageChatId,
                previewBody: arg.previewPrompt,
                escape: nowChatroom.type === 'character' && nowChatroom.escapeOutput,
                rememberToolUsage: DBState.db.rememberToolUsage,
                revenantWorkflowId: workflowSession.workflowId,
                revenantWorkflowDependency: revenantMainDependency,
                revenantRoomId: outgoingChat.id,
                onRevenantJobCreated: (jobId, createdAt) => {
                    revenantMainJobId = jobId
                    registerRevenantRequestStatus({
                        jobId,
                        statusId: messageChatId,
                        workflowId: workflowSession.workflowId,
                        roomId: outgoingChat.id,
                        characterId: currentChar.chaId,
                        kind: 'main',
                        label: generationInfo?.model,
                        startedAt: createdAt,
                        deferStart: !!revenantMainDependency,
                    })
                    lifecycle.onJobCreated?.(jobId, createdAt)
                },
                onRevenantJobRegistrationUnavailable: error => {
                    revenantMainRegistrationError = error
                    lifecycle.onJobRegistrationUnavailable?.(error)
                },
                onRevenantProviderStarted: lifecycle.onProviderStarted,
                onOutputRepetitionDetected: () => {
                    void cancelRevenantGeneration(messageChatId).catch(error => {
                        console.error('[RepetitionDetection] Failed to cancel server generation:', error)
                    })
                },
                onRevenantTerminal: terminal => {
                    if (revenantMainJobId) {
                        finishRevenantJobRequestStatus(revenantMainJobId, terminal, messageChatId)
                    }
                    lifecycle.onTerminal?.(terminal)
                },
            },
            'model',
            abortSignal,
        )
    let req: Awaited<ReturnType<typeof requestMainGeneration>>
    try {
        req = await (async () => {
            if (!workflowSession.workflowId) return requestMainGeneration()
            const mainGeneration = coordinateRevenantGeneration(requestMainGeneration, {
                // HTTP streams return before lazy fetch; keep registration open for that path. Plugins must register before returning.
                resultKeepsRegistrationOpen: result => result.type === 'streaming' && revenantMainBackend === 'http',
                onProviderStarted: revenantMainDependency ? () => (chatProcessState.stage = 3) : undefined,
            })
            const mainJobId = await mainGeneration.registered
            if (mainJobId && plannedHypaExecution) {
                await prepareRevenantHypaExecution(workflowSession.workflowId, plannedHypaExecution)
            }
            return mainGeneration.result
        })()
    } catch (error) {
        if (abortSignal.aborted) return finishCancelledGeneration()
        await failMainGeneration(errorMessage(error), { showError: !shouldSuppressGenerationErrorModal(error) })
        chatProcessState.busy = false
        return false
    }

    // The accessor prevents TypeScript from keeping obsolete AbortSignal narrowing across awaits.
    const generationWasAborted = () => abortSignal.aborted
    if (generationWasAborted()) {
        return finishCancelledGeneration()
    }
    if (req.type === 'fail') {
        return failMainGeneration(req.result, { showError: !shouldSuppressGenerationErrorModal(req) })
    }

    if (workflowSession.workflowId && !revenantMainJobId) {
        return failMainGeneration(
            revenantMainRegistrationError instanceof Error
                ? revenantMainRegistrationError.message
                : 'The configured chat provider completed without dispatching a durable model request. The provider must use the shared LLM transport; plugin providers must issue the model request through nativeFetch or risuFetch.',
        )
    }

    if (arg.detachSignal?.aborted && req.type !== 'streaming') {
        finishGenerationDetachment()
        return false
    }

    if (revenantMainDependency && workflowSession.workflowId) {
        try {
            const remoteSelection = await waitForRevenantHypaExecution<{
                memory: SerializableHypaV3Data
            }>(workflowSession.workflowId, abortSignal)
            currentChat = DBState.db.characters[selectedChar].chats[selectedChat]
            currentChat.hypaV3Data = structuredClone(remoteSelection.memory)
            DBState.db.characters[selectedChar].chats[selectedChat].hypaV3Data = currentChat.hypaV3Data
        } catch (error) {
            if (abortSignal.aborted) return finishCancelledGeneration()
            throw error
        }
    }

    if (isDebugEnabled()) {
        console.debug(req)
    }
    arg.onMainRequestResult?.({
        toolExecuted: req.type === 'success' && req.toolExecuted === true,
    })
    if (req.model) {
        generationInfo.model = getGenerationModelString(req.model)
        if (isDebugEnabled()) {
            console.debug(generationInfo.model, req.model)
        }
    }
    try {
        await updateRevenantGenerationMetadata(messageChatId, {
            generationInfo,
            promptInfo,
            rerollSnapshot,
        })
    } catch (error) {
        console.error('[GenerationJob] Failed to update generation metadata:', error)
    }

    if (arg.previewPrompt && req.type === 'success') {
        previewBody = req.result
        return true
    }
    const workflowId = workflowSession.workflowId
    if (!workflowId) throw new Error('Chat generation has no server workflow')

    if (abortSignal.aborted === true) {
        return finishCancelledGeneration()
    }
    if (req.type === 'streaming') {
        const reader = req.result.getReader()
        const initialTarget = ensureLiveGenerationTarget()
        if (!initialTarget) {
            void reader.cancel().catch(() => {})
            throw new Error('Generation chat is no longer available')
        }
        initialTarget.chat.isStreaming = true
        let rawResult = ''
        let streamAborted: boolean = abortSignal.aborted
        let streamDetached: boolean = arg.detachSignal?.aborted === true
        let streamFailure: unknown
        const abortReader = () => {
            streamAborted = true
            void reader.cancel().catch(() => {})
        }
        const detachReader = () => {
            streamDetached = true
            if (revenantMainJobId) {
                setRevenantGenerationLocallyObserved(revenantMainJobId, false)
            }
            void reader.cancel(DETACH_STREAM).catch(() => {})
        }
        abortSignal.addEventListener('abort', abortReader, { once: true })
        arg.detachSignal?.addEventListener('abort', detachReader, { once: true })
        if (streamDetached) detachReader()
        try {
            while (streamAborted === false && streamDetached === false) {
                let readed: ReadableStreamReadResult<{ [key: string]: string }>
                try {
                    readed = await reader.read()
                } catch (error) {
                    if (abortSignal.aborted || streamAborted) {
                        streamAborted = true
                        break
                    }
                    streamFailure = error
                    break
                }
                if (readed.value) {
                    rawResult = Object.values(readed.value)[0] || ''
                    const liveTarget = ensureLiveGenerationTarget()
                    if (!liveTarget) {
                        streamFailure = new Error('Generation chat is no longer available')
                        break
                    }
                    setGenerationMessageContent(liveTarget.message, reformatContent(rawResult))
                }
                if (readed.done) {
                    break
                }
            }
        } finally {
            abortSignal.removeEventListener('abort', abortReader)
            arg.detachSignal?.removeEventListener('abort', detachReader)
            void reader.cancel().catch(() => {})
        }

        if (streamDetached) {
            finishGenerationDetachment()
            return false
        }
        if (streamAborted || abortSignal.aborted) {
            return finishCancelledGeneration(rawResult || undefined)
        }
        if (streamFailure) {
            return failMainGeneration(errorMessage(streamFailure), {
                showError: !shouldSuppressGenerationErrorModal(streamFailure),
                content: rawResult,
            })
        }
    }
    // Server postprocessing uses raw text; keep the preview until its canonical result arrives.
    return await waitForServerWorkflow(workflowId)
}
