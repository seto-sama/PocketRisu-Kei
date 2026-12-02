import { tick } from 'svelte'
import {
    type Chat,
    type Message,
    type character,
} from '../../../storage/database.svelte'
import { DBState, invalidateChatMessageRender } from '../../../stores.svelte'
import {
    awaitChatGenerationCanonical,
    beginChatGenerationProjection,
} from '../../../storage/chatWorkingCopy'
import { endStatus, hasRequestStatus, requestStatusIdForJob, type RequestKind } from '../../../status/requestStatus'
import { recoverHypaV3SummaryJobs } from '../../memory/hypav3'
import { recoverRevenantLuaJobsForChat } from '../../scriptings'
import {
    listRecoverableAuxiliaryGenerations,
} from '../auxiliary'
import {
    consumeRevenantGenerationJob,
    isRevenantGenerationLocallyObserved,
    listRecoverableGenerations,
    setRevenantGenerationLocallyObserved,
} from '../transport/client'
import {
    readRecoverableGenerationContent,
    subscribeRecoverableGeneration,
} from '../transport/stream'
import {
    isRevenantJobActive,
    type RecoverableAuxiliaryJob,
    type RecoverableGenerationJob,
    type RevenantRerollSnapshot,
    type RevenantWorkflow,
} from '../types'
import {
    finishRevenantWorkflow,
    getActiveRevenantWorkflow,
    getRevenantWorkflow,
    getRevenantWorkflowResumeContext,
    type RevenantWorkflowResumeContext,
    updateRevenantWorkflowStep,
} from '../workflow/workflow'
import {
    finishRevenantChatRequestStatuses,
    finishRevenantJobRequestStatus,
    observeRevenantJobRequestText,
    registerRevenantRequestStatus,
} from '../jobStatus'
import { applyCancelledGenerationProjection } from './chatCancellation'
import { serviceRevenantClientActions } from '../workflow/clientActions.svelte'
import { observeRevenantServerImageActions } from '../workflow/imageWorkflow'
import { observeRevenantWorkflowRequests } from '../workflow/requestStatus'
import {
    clientActionRecoveryMode,
    recoveryStatusAction,
    shouldDiscardTerminalWorkflowJob,
    shouldWaitForMainJobRegistration,
} from './chatRecoveryPolicy'

interface ChatRecoveryDependencies {
    isChatBusy: () => boolean
}

export interface RevenantChatRecoveryOptions {
    onDeferredRecovered?: (count: number) => void
}

let dependencies: ChatRecoveryDependencies = {
    isChatBusy: () => false,
}

const recoveringGenerationChats = new Set<string>()
const recoveringAuxiliaryGenerationChats = new Set<string>()
const notifiedRecoveryJobs = new Set<string>()
const recoveryRetryAt = new Map<string, number>()
const recoveryFallbackTimers = new Map<string, ReturnType<typeof setTimeout>>()
const recoveryStreamSubscriptions = new Map<string, {
    unsubscribe: () => void
    characterId: string
    roomId: string
    workflowId?: string
    messageChatId: string
    rerollSnapshot?: RevenantRerollSnapshot
}>()

function invalidateRecoveredMessage(character: character, messageIndex: number): void {
    invalidateChatMessageRender(messageIndex)
}

function resolveCurrentRecoveryTarget(options: {
    characterId: string
    roomId: string
    messageChatId: string
    rerollTargetChatId?: string
    rerollTargetIndex?: number
}): { character: character, chat: Chat, message: Message, messageIndex: number } | undefined {
    const currentCharacter = DBState.db.characters.find(item =>
        item?.chaId === options.characterId)
    const currentChat = currentCharacter?.chats.find(item =>
        item?.id === options.roomId && !item._placeholder)
    if (!currentCharacter || !currentChat) return undefined

    let currentMessage = currentChat.message.find(item =>
        item?.chatId === options.messageChatId)
    if (!currentMessage && options.rerollTargetChatId) {
        currentMessage = currentChat.message.find(item =>
            item?.chatId === options.rerollTargetChatId)
    }
    if (!currentMessage && options.rerollTargetIndex !== undefined) {
        currentMessage = currentChat.message[options.rerollTargetIndex]
    }
    if (!currentMessage) return undefined

    return {
        character: currentCharacter,
        chat: currentChat,
        message: currentMessage,
        messageIndex: currentChat.message.indexOf(currentMessage),
    }
}

export function configureRevenantGenerationChatRecovery(
    nextDependencies: ChatRecoveryDependencies,
): void {
    dependencies = nextDependencies
}

export function clearRevenantRecoveryForChat(
    character: character,
    chat: Chat,
    options: { preserveProjection?: boolean, cancelled?: boolean, failed?: boolean } = {},
): void {
    awaitChatGenerationCanonical(character.chaId, chat.id)
    finishRevenantChatRequestStatuses(
        chat.id,
        options.cancelled ? 'aborted' : options.failed ? 'failed' : 'done',
    )
    for (const [jobId, subscription] of recoveryStreamSubscriptions) {
        if (
            subscription.characterId !== character.chaId
            || subscription.roomId !== chat.id
        ) continue
        if (options.preserveProjection) {
            const currentTarget = resolveCurrentRecoveryTarget({
                characterId: character.chaId,
                roomId: chat.id,
                messageChatId: subscription.messageChatId,
                rerollTargetChatId: subscription.rerollSnapshot?.targetMessage.chatId,
                rerollTargetIndex: subscription.rerollSnapshot?.targetIndex,
            })
            const targetMessage = currentTarget?.message
            applyCancelledGenerationProjection(chat, {
                messageChatId: subscription.messageChatId,
                content: targetMessage?.recoveryDisplayData ?? '',
                targetMessage,
                rerollSnapshot: subscription.rerollSnapshot,
            })
        }
        subscription.unsubscribe()
        recoveryStreamSubscriptions.delete(jobId)
        endStatus(
            subscription.messageChatId,
            options.cancelled ? 'aborted' : 'done',
            { now: Date.now() },
        )
    }
    if (chat.isStreaming) chat.isStreaming = false
    for (const message of chat.message) {
        if (message.isRecovering !== undefined) delete message.isRecovering
        if (message.recoveryDisplayData !== undefined) delete message.recoveryDisplayData
    }
}

function auxiliaryRequestKind(jobType: string): RequestKind {
    switch (jobType) {
        case 'translate': return 'translate'
        case 'memory': return 'memory'
        default: return 'sub'
    }
}

function startRecoveryStatus(
    jobId: string,
    kind: RequestKind,
    chatId: string,
    startedAt = Date.now(),
    statusId = jobId,
    label = '',
    workflowId?: string,
): void {
    if (notifiedRecoveryJobs.has(jobId)) return
    notifiedRecoveryJobs.add(jobId)
    registerRevenantRequestStatus({
        jobId,
        statusId,
        workflowId,
        roomId: chatId,
        kind,
        label,
        startedAt,
    })
}

export function updateRevenantAuxiliaryRecoveryStatus(
    job: RecoverableAuxiliaryJob,
    chatId: string,
): void {
    // Workflow-owned request lifecycle comes from its complete job snapshot.
    if (job.workflowId) {
        observeRevenantWorkflowRequests(job.workflowId)
        return
    }
    const statusId = requestStatusIdForJob(job)
    const action = recoveryStatusAction(
        job.status,
        notifiedRecoveryJobs.has(job.jobId) || hasRequestStatus(statusId),
        { startQueued: false },
    )
    if (action === 'none') return
    if (action === 'start') {
        startRecoveryStatus(
            job.jobId,
            auxiliaryRequestKind(job.jobType),
            chatId,
            job.dispatchedAt!,
            statusId,
            '',
            job.workflowId,
        )
    }
    else if (action === 'done') {
        finishRevenantJobRequestStatus(job.jobId, { status: 'generated' }, statusId)
    }
    else if (action === 'aborted') {
        finishRevenantJobRequestStatus(job.jobId, { status: 'cancelled' }, statusId)
    }
    else {
        finishRevenantJobRequestStatus(job.jobId, {
            status: job.status === 'interrupted' || job.status === 'failed_partial'
                ? job.status
                : 'failed',
            finishReason: job.error,
        }, statusId)
    }
}

function updateMainRecoveryStatus(job: RecoverableGenerationJob, chatId: string): void {
    const statusId = requestStatusIdForJob(job)
    const action = recoveryStatusAction(
        job.status,
        notifiedRecoveryJobs.has(job.jobId) || hasRequestStatus(statusId),
        { startQueued: false },
    )
    if (action === 'start') {
        startRecoveryStatus(
            job.jobId,
            'main',
            chatId,
            job.createdAt,
            statusId,
            job.generationInfo?.model ?? '',
            job.workflowId,
        )
        return
    }
    // Don't resurrect a toast for a request that finished before this page saw it; an observed
    // one closes once the provider job is terminal, independent of slower Lua/postprocess work.
    if (action === 'none') return
    if (action === 'done') {
        finishRevenantJobRequestStatus(job.jobId, { status: 'generated' }, statusId)
    }
    else if (action === 'aborted') {
        finishRevenantJobRequestStatus(job.jobId, { status: 'cancelled' }, statusId)
    }
    else {
        finishRevenantJobRequestStatus(job.jobId, {
            status: job.status === 'interrupted' || job.status === 'failed_partial'
                ? job.status
                : 'failed',
            finishReason: job.finishReason,
        }, statusId)
    }
}

function runDeferredRecovery(
    character: character,
    chat: Chat,
    options: RevenantChatRecoveryOptions,
): void {
    const recoveryKey = `${character.chaId}/${chat.id}`
    if (
        dependencies.isChatBusy()
        || recoveringGenerationChats.has(recoveryKey)
    ) {
        scheduleRecoveryFallback(character, chat, options)
        return
    }
    void recoverRevenantGenerationsForChat(character, chat, options)
        .then(recovered => {
            if (recovered > 0) options.onDeferredRecovered?.(recovered)
        })
        .catch(error => {
            console.warn('[GenerationJob] Deferred chat recovery unavailable:', error)
            scheduleRecoveryFallback(character, chat, options)
        })
}

function scheduleRecoveryFallback(
    character: character,
    chat: Chat,
    options: RevenantChatRecoveryOptions,
): void {
    const recoveryKey = `${character.chaId}/${chat.id}`
    if (recoveryFallbackTimers.has(recoveryKey)) return
    const timer = setTimeout(() => {
        recoveryFallbackTimers.delete(recoveryKey)
        runDeferredRecovery(character, chat, options)
    }, 5000)
    recoveryFallbackTimers.set(recoveryKey, timer)
}

async function restoreStoppedReroll(
    character: character,
    chat: Chat,
    context: RevenantWorkflowResumeContext,
): Promise<void> {
    const snapshot = context.rerollSnapshot
    if (!snapshot) return
    const chatIndex = character.chats.findIndex(item => item?.id === chat.id)
    if (chatIndex < 0) return
    const currentChat = character.chats[chatIndex]
    applyCancelledGenerationProjection(currentChat, {
        messageChatId: context.messageChatId,
        content: '',
        rerollSnapshot: snapshot,
    })
    // The workflow input already holds the pre-reroll chat; keep this projection-owned until canonical sync.
    awaitChatGenerationCanonical(character.chaId, currentChat.id)
}

function scheduleRevenantAuxiliaryRecovery(character: character, chat: Chat): void {
    const recoveryKey = `${character.chaId}/${chat.id}`
    if (
        dependencies.isChatBusy()
        || recoveringAuxiliaryGenerationChats.has(recoveryKey)
    ) return
    recoveringAuxiliaryGenerationChats.add(recoveryKey)
    void (async () => {
        const jobs = (await listRecoverableAuxiliaryGenerations())
            .filter(job =>
                job.characterId === character.chaId
                && job.roomId === chat.id
                && !isRevenantGenerationLocallyObserved(job.jobId))
        if (dependencies.isChatBusy()) return
        jobs
            .filter(job => job.jobType !== 'translate')
            .forEach(job => updateRevenantAuxiliaryRecoveryStatus(job, chat.id))

        if (jobs.some(job => job.jobType === 'otherAx')) {
            await recoverRevenantLuaJobsForChat(character, chat)
        }
        if (jobs.some(job => job.jobType === 'memory')) {
            await recoverHypaV3SummaryJobs(character, chat, {
                onJobUpdate: job => updateRevenantAuxiliaryRecoveryStatus(job, chat.id),
            })
        }
    })().catch(error => {
        console.warn('[GenerationJob] Auxiliary chat recovery unavailable:', error)
    }).finally(() => {
        recoveringAuxiliaryGenerationChats.delete(recoveryKey)
    })
}

export async function recoverRevenantGenerationsForChat(
    character: character,
    chat: Chat,
    options: RevenantChatRecoveryOptions = {},
): Promise<number> {
    if (dependencies.isChatBusy() || !character?.chaId || !chat?.id || chat._placeholder) return 0
    const recoveryKey = `${character.chaId}/${chat.id}`
    if (recoveringGenerationChats.has(recoveryKey)) return 0
    const scheduledFallback = recoveryFallbackTimers.get(recoveryKey)
    if (scheduledFallback) {
        clearTimeout(scheduledFallback)
        recoveryFallbackTimers.delete(recoveryKey)
    }
    recoveringGenerationChats.add(recoveryKey)
    let recovered = 0
    try {
        let activeWorkflow = await getActiveRevenantWorkflow(character.chaId, chat.id)
        if (activeWorkflow) observeRevenantServerImageActions(activeWorkflow)
        if (activeWorkflow) observeRevenantWorkflowRequests(activeWorkflow.workflowId)
        const hasWaitingClientStep = activeWorkflow?.steps.some(step =>
            step.status === 'waiting_client') === true
        const hypaMemoryCheckpoint = activeWorkflow?.steps
            .find(step => step.key === 'memory.hypav3' && step.status === 'completed')
            ?.metadata?.hypaMemory
        const applyHypaMemoryCheckpoint = (target: Chat) => {
            if (
                hypaMemoryCheckpoint
                && typeof hypaMemoryCheckpoint === 'object'
                && Array.isArray((hypaMemoryCheckpoint as { summaries?: unknown }).summaries)
            ) {
                target.hypaV3Data = structuredClone(hypaMemoryCheckpoint) as Chat['hypaV3Data']
            }
        }
        applyHypaMemoryCheckpoint(chat)
        const mainJobs = await listRecoverableGenerations()
        if (dependencies.isChatBusy()) return 0
        const currentChatMainJobs = mainJobs.filter(job =>
            job.characterId === character.chaId
            && job.roomId === chat.id)
        if (
            activeWorkflow
            && currentChatMainJobs.length === 0
            && !hasWaitingClientStep
            && shouldWaitForMainJobRegistration(activeWorkflow.createdAt)
        ) {
            // Prompt construction is local-only; wait only for the originating page's main-job registration.
            scheduleRecoveryFallback(character, chat, options)
            return 0
        }
        // With the chat process idle no local observer remains, so let recovery finish a past materialization failure.
        currentChatMainJobs
            .filter(job =>
                !isRevenantJobActive(job.status)
                && isRevenantGenerationLocallyObserved(job.jobId))
            .forEach(job => setRevenantGenerationLocallyObserved(job.jobId, false))
        const waitingClientRecoveryMode = clientActionRecoveryMode(
            hasWaitingClientStep,
            currentChatMainJobs.length,
        )
        if (waitingClientRecoveryMode !== 'none' && activeWorkflow) {
            const clientActionRecovery = serviceRevenantClientActions(activeWorkflow, character)
            if (waitingClientRecoveryMode === 'blocking') {
                await clientActionRecovery
                return 0
            }
            // Post-model Lua/client actions can outlast generation; recover them concurrently so the main projection shows now.
            void clientActionRecovery
                .catch(error => {
                    console.warn('[GenerationWorkflow] Client action recovery paused:', error)
                })
        }
        if (currentChatMainJobs.length === 0) {
            const detachedSubscription = [...recoveryStreamSubscriptions.values()].find(subscription =>
                subscription.characterId === character.chaId
                && subscription.roomId === chat.id)
            const terminalWorkflow = detachedSubscription?.workflowId
                ? await getRevenantWorkflow(detachedSubscription.workflowId).catch(() => undefined)
                : undefined
            const cancelled = terminalWorkflow?.status === 'cancelled'
            const messageWasMaterialized = activeWorkflow?.steps.some(step =>
                step.key === 'message.materialize' && step.status === 'completed') === true
            const failed = terminalWorkflow?.status === 'failed'
                || (!!activeWorkflow && !messageWasMaterialized)
            clearRevenantRecoveryForChat(character, chat, {
                preserveProjection: cancelled,
                cancelled,
                failed,
            })
            if (activeWorkflow) {
                if (messageWasMaterialized) {
                    await updateRevenantWorkflowStep(activeWorkflow.workflowId, 'postprocess', 'skipped')
                    await finishRevenantWorkflow(activeWorkflow.workflowId, 'completed')
                }
                else {
                    // No durable provider job: never rerun another device's trigger, Lua or prompt assembly.
                    // Treat the abandoned submission as failed and restore the reroll branch if needed.
                    const resumeContext = getRevenantWorkflowResumeContext(activeWorkflow)
                    await updateRevenantWorkflowStep(
                        activeWorkflow.workflowId,
                        'model.main',
                        'failed',
                        { error: 'Main generation job was not registered' },
                    ).catch(() => {})
                    await finishRevenantWorkflow(activeWorkflow.workflowId, 'failed').catch(() => {})
                    if(resumeContext){
                        await restoreStoppedReroll(character, chat, resumeContext).catch(error => {
                            console.warn('[GenerationWorkflow] Failed to restore stopped reroll:', error)
                        })
                    }
                }
            }
        }
        const isDetachedJobForCurrentChat = (job: {
            jobId: string
            characterId?: string
            roomId?: string
        }) =>
            job.characterId === character.chaId
            && job.roomId === chat.id
            && !isRevenantGenerationLocallyObserved(job.jobId)

        const jobs = mainJobs
            .filter(isDetachedJobForCurrentChat)
            .sort((a, b) => a.createdAt - b.createdAt)
        jobs.filter(job => !job.workflowId).forEach(job => updateMainRecoveryStatus(job, chat.id))
        for (const job of jobs) {
            const messageChatId = job.chatId
            if (Date.now() < (recoveryRetryAt.get(job.jobId) ?? 0)) break
            const isActiveGeneration = isRevenantJobActive(job.status)
            // The workflow can turn terminal before its job and projection shut down, so active-only lookup may
            // return null; recover ownership from the job's workflow instead of treating this as a client edit.
            const ownershipWorkflow = activeWorkflow?.workflowId === job.workflowId
                ? activeWorkflow
                : await getRevenantWorkflow(job.workflowId).catch(() => undefined)
            if (shouldDiscardTerminalWorkflowJob(
                ownershipWorkflow?.status,
                isActiveGeneration,
            )) {
                // Cancellation may have won after a concurrent swipe deletion; keep the newer chat and ack the job
                // so it isn't left recovering on every reload.
                clearRevenantRecoveryForChat(character, chat, {
                    cancelled: ownershipWorkflow?.status === 'cancelled',
                    failed: ownershipWorkflow?.status === 'failed',
                })
                await consumeRevenantGenerationJob(job.jobId)
                setRevenantGenerationLocallyObserved(job.jobId, false)
                recovered++
                continue
            }
            const workflowBaseChat = ownershipWorkflow?.context?.inputCommit?.chat ?? chat
            if (
                workflowBaseChat?.id === chat.id
                && Array.isArray(workflowBaseChat.message)
            ) {
                beginChatGenerationProjection(character.chaId, workflowBaseChat, {
                    messageChatId,
                    rerollSnapshot: job.rerollSnapshot,
                })
                if (!isActiveGeneration) {
                    awaitChatGenerationCanonical(character.chaId, chat.id)
                }
            }
            const existingMessage = chat.message.find(message => message?.chatId === messageChatId)
            const rerollSnapshot = job.rerollSnapshot
            let snapshotTarget: Message | undefined
            if (rerollSnapshot) {
                const snapshotId = rerollSnapshot.targetMessage.chatId
                snapshotTarget = snapshotId
                    ? chat.message.find(message => message?.chatId === snapshotId)
                    : chat.message[rerollSnapshot.targetIndex]
                snapshotTarget ??= chat.message[rerollSnapshot.targetIndex]
                if (!snapshotTarget) {
                    snapshotTarget = structuredClone(rerollSnapshot.targetMessage)
                    chat.message.splice(
                        rerollSnapshot.targetIndex,
                        Math.max(0, chat.message.length - rerollSnapshot.targetIndex),
                        snapshotTarget,
                        ...structuredClone(rerollSnapshot.trailingMessages),
                    )
                }
            }
            const targetMessage = snapshotTarget ?? existingMessage
            const msgIndex = targetMessage
                ? chat.message.indexOf(targetMessage)
                : chat.message.length
            const message: Message = targetMessage ?? {
                role: 'char',
                data: '',
            }
            if (!isActiveGeneration && !job.workflowId) {
                // Standalone main jobs have no server postprocess; recover here and ack via the shared consume route
                // so a reload can't leave the message locked.
                const recoveredContent = await readRecoverableGenerationContent(job)
                applyCancelledGenerationProjection(chat, {
                    messageChatId,
                    content: recoveredContent,
                    targetMessage,
                    rerollSnapshot,
                })
                await consumeRevenantGenerationJob(job.jobId)
                setRevenantGenerationLocallyObserved(job.jobId, false)
                endStatus(
                    requestStatusIdForJob(job),
                    job.status === 'generated'
                        ? 'done'
                        : job.status === 'cancelled' ? 'aborted' : 'failed',
                    { now: job.completedAt ?? Date.now() },
                )
                invalidateRecoveredMessage(character, Math.max(0, msgIndex))
                recovered++
                continue
            }
            if (job.status === 'cancelled') {
                const recoveredContent = await readRecoverableGenerationContent(job)
                applyCancelledGenerationProjection(chat, {
                    messageChatId,
                    content: recoveredContent,
                    targetMessage,
                    rerollSnapshot,
                })
                endStatus(requestStatusIdForJob(job), 'aborted', { now: job.completedAt ?? Date.now() })
                invalidateRecoveredMessage(character, Math.max(0, msgIndex))
                recovered++
                continue
            }
            const hasLiveRecoveryStream = recoveryStreamSubscriptions.has(job.jobId)
            const previousRecoveryDisplay = message.recoveryDisplayData
            const wasRecovering = message.isRecovering === true
            chat.isStreaming = true
            message.isRecovering = true
            if (!hasLiveRecoveryStream) {
                if (job.projection?.content) {
                    message.recoveryDisplayData = job.projection.content
                }
                else {
                    delete message.recoveryDisplayData
                }
            }
            Object.assign(message, {
                saying: character.chaId,
                time: job.completedAt || job.updatedAt || Date.now(),
                generationInfo: job.generationInfo ?? {
                    generationId: messageChatId,
                    model: 'Recovered server generation',
                },
                promptInfo: job.promptInfo,
            })
            // A reroll overlays the old message without taking its identity; the new id commits only on success.
            if (!snapshotTarget) message.chatId = messageChatId
            if (!targetMessage) chat.message.push(message)
            if (
                !wasRecovering
                || previousRecoveryDisplay !== message.recoveryDisplayData
                || !targetMessage
            ) {
                invalidateRecoveredMessage(character, msgIndex)
                await tick()
            }
            if (isActiveGeneration) {
                if (!recoveryStreamSubscriptions.has(job.jobId)) {
                    const statusId = requestStatusIdForJob(job)
                    const unsubscribe = subscribeRecoverableGeneration(job, {
                        onProviderStarted: startedAt => startRecoveryStatus(
                            job.jobId, 'main', chat.id, startedAt, statusId,
                            job.generationInfo?.model ?? '', job.workflowId,
                        ),
                        onProgress: progress => {
                            observeRevenantJobRequestText(job.jobId, progress)
                        },
                        onContent: content => {
                            // Hydration can replace the captured objects; resolve the displayed ones per event to avoid writing a detached snapshot.
                            const currentTarget = resolveCurrentRecoveryTarget({
                                characterId: character.chaId,
                                roomId: chat.id,
                                messageChatId,
                                rerollTargetChatId: rerollSnapshot?.targetMessage.chatId,
                                rerollTargetIndex: rerollSnapshot?.targetIndex,
                            })
                            const liveCharacter = currentTarget?.character ?? character
                            const liveChat = currentTarget?.chat ?? chat
                            const liveMessage = currentTarget?.message ?? message
                            const liveMessageIndex = currentTarget?.messageIndex ?? msgIndex
                            if (liveMessage.recoveryDisplayData === content) return
                            liveMessage.recoveryDisplayData = content
                            liveMessage.isRecovering = true
                            liveChat.isStreaming = true
                            // Same per-message invalidation as local edits and swipe navigation.
                            invalidateRecoveredMessage(liveCharacter, liveMessageIndex)
                        },
                        onDone: (terminal, usage) => {
                            finishRevenantJobRequestStatus(
                                job.jobId,
                                terminal ?? { status: 'generated' },
                                statusId,
                                usage?.completionTokens !== undefined
                                    ? { responseTokens: usage.completionTokens }
                                    : undefined,
                            )
                            // Keep the subscription until refresh classifies the workflow; cancellation needs it to commit the last projection.
                            setTimeout(() => {
                                runDeferredRecovery(character, chat, options)
                            })
                        },
                        onError: error => {
                            recoveryStreamSubscriptions.delete(job.jobId)
                            console.warn('[GenerationJob] Live recovery stream unavailable; using database fallback:', error)
                            scheduleRecoveryFallback(character, chat, options)
                        },
                    })
                    recoveryStreamSubscriptions.set(job.jobId, {
                        unsubscribe,
                        characterId: character.chaId,
                        roomId: chat.id,
                        workflowId: job.workflowId,
                        messageChatId,
                        rerollSnapshot,
                    })
                }
                break
            }
            const activeSubscription = recoveryStreamSubscriptions.get(job.jobId)
            if (activeSubscription) {
                activeSubscription.unsubscribe()
                recoveryStreamSubscriptions.delete(job.jobId)
            }
            // The server postprocess worker completes terminal jobs; keep the raw preview until hydration, never re-running scripts.
            recoveryRetryAt.set(job.jobId, Date.now() + 1000)
            break
        }
        if (jobs.length === 0 || recovered === jobs.length) {
            scheduleRevenantAuxiliaryRecovery(character, chat)
        }
        return recovered
    }
    finally {
        recoveringGenerationChats.delete(recoveryKey)
    }
}
