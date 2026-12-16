import { createEntityId } from '../../id'
import { cloneStoredValue } from '../../storage/cloneStoredValue'
import { applyCancelledGenerationProjection } from './recovery/chatCancellation'
import type { Chat, Message } from '../../storage/database.svelte'
import { awaitChatGenerationCanonical, endChatGenerationProjection } from '../../storage/chatWorkingCopy'
import type { RevenantRerollSnapshot, RevenantWorkflowStepStatus } from './types'
import { finishRevenantWorkflow, updateRevenantWorkflowStep } from './workflow'

export type ChatGenerationTarget = {
    characterId: string
    roomId: string
}

export function createChatGenerationSession(target: ChatGenerationTarget) {
    let workflowId: string | undefined

    return {
        get workflowId() {
            return workflowId
        },
        adopt(nextWorkflowId: string) {
            workflowId = nextWorkflowId
        },
        clear() {
            workflowId = undefined
        },
        async setStep(stepKey: string, status: RevenantWorkflowStepStatus, metadata?: Record<string, unknown>) {
            if (!workflowId) return
            try {
                await updateRevenantWorkflowStep(workflowId, stepKey, status, metadata)
            } catch (error) {
                console.error(`[GenerationWorkflow] Failed to update ${stepKey} to ${status}:`, error)
            }
        },
        async finish(status: 'completed' | 'cancelled' | 'failed') {
            if (!workflowId) return
            const terminalWorkflowId = workflowId
            if (status !== 'completed') {
                awaitChatGenerationCanonical(target.characterId, target.roomId)
            }
            try {
                await finishRevenantWorkflow(terminalWorkflowId, status)
                workflowId = undefined
                if (status === 'completed') {
                    endChatGenerationProjection(target.characterId, target.roomId)
                }
            } catch (error) {
                console.error(`[GenerationWorkflow] Failed to finish ${terminalWorkflowId}:`, error)
            }
        },
    }
}

export function findGenerationTargetMessageIndex(messages: Message[]) {
    for (let index = messages.length - 1; index >= 0; index--) {
        const message = messages[index]
        if (!message.isComment && !message.disabled) {
            return message.role === 'char' ? index : -1
        }
    }
    return -1
}

export function isGenerationOwnedMessage(input: {
    message: Message
    messageIndex: number
    generationTargetIndex: number
    roomIsResponding: boolean
}) {
    if (input.message.role !== 'char') return false
    if (input.roomIsResponding) {
        return input.messageIndex === input.generationTargetIndex
    }
    return input.message.isRecovering === true
}

export interface PreparedChatReroll {
    messageChatId: string
    originalChat: Chat
    rerollSnapshot: RevenantRerollSnapshot
}

export function prepareChatReroll(chat: Chat): PreparedChatReroll | null {
    const last = findGenerationTargetMessageIndex(chat.message)
    if (last < 0) return null

    // A reroll replaces the responses since the last user message or previous turn by this speaker.
    const speaker = chat.message[last].saying
    let targetIndex = last
    while (targetIndex > 0) {
        const previous = chat.message[targetIndex - 1]
        if (previous.role === 'user' || previous.saying === speaker) break
        targetIndex--
    }
    if (targetIndex === 0) return null

    const originalChat = cloneStoredValue(chat)
    return {
        messageChatId: createEntityId(),
        originalChat,
        rerollSnapshot: {
            targetIndex,
            targetMessage: originalChat.message[targetIndex],
            trailingMessages: originalChat.message.slice(last + 1),
        },
    }
}

export function restoreFailedReroll(
    chat: Chat,
    { messageChatId, originalChat, rerollSnapshot }: PreparedChatReroll,
    { abortRequested, workflowId }: { abortRequested: boolean; workflowId?: string },
) {
    const target = chat.message[rerollSnapshot.targetIndex]
    // A canonical refresh may already have replaced this preview.
    if (target?.chatId !== messageChatId) return
    if (abortRequested && target.data?.trim()) {
        applyCancelledGenerationProjection(chat, {
            messageChatId,
            content: target.data,
            targetMessage: target,
            rerollSnapshot,
        })
    } else if (!abortRequested || !workflowId) {
        const { targetIndex } = rerollSnapshot
        chat.message.splice(targetIndex, 1, ...originalChat.message.slice(targetIndex))
        chat.isStreaming = false
    }
}
