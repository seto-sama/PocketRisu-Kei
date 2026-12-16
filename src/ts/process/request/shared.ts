import { getChatPage } from 'src/ts/storage/chatSelection.svelte'
import { createEntityId } from 'src/ts/id'
import type { RequestDataArgumentExtended } from './request'
import type { OpenAIChat } from '../index.svelte'
import {
    getRevenantOperationJobType,
    type RevenantGenerationRequest,
    type RevenantProviderJobSpec,
    type ModelModeExtended,
} from '../revenant'
import { getLocalRevenantWorkflow, getRevenantWorkflowStepKey } from '../revenant/workflow'

export type { ModelModeExtended } from '../revenant'

export function hasMessagePayload(message: OpenAIChat): boolean {
    if (message.content.trim().length > 0) return true
    if ((message.multimodals?.length ?? 0) > 0) return true
    return message.thoughts?.some(thought => thought.trim().length > 0) ?? false
}

export function removeEmptyChatMessages(messages: OpenAIChat[]): OpenAIChat[] {
    return messages.filter(hasMessagePayload)
}

export function ensureRequestGenerationId(
    arg: Pick<RequestDataArgumentExtended, 'chatId' | 'revenantRequestId'>,
): string {
    return arg.chatId ?? (arg.revenantRequestId ??= `aux-${createEntityId()}`)
}

export function getRequestStatusNavigationId(arg: RequestDataArgumentExtended): string | undefined {
    if (arg.chatId) return arg.chatId
    const operation = arg.revenantOperationContext
    if (operation?.kind === 'translation' && operation.target?.messageChatId) {
        return operation.target.messageChatId
    }
    return arg.revenantRoomId
}

export function buildGenerationRequest(
    arg: RequestDataArgumentExtended,
    usageIdentity?: Pick<RevenantProviderJobSpec, 'usageProviderId' | 'usageModelId' | 'usageServiceTier'>,
): RevenantGenerationRequest | undefined {
    const mode = arg.mode
    if (!mode) return undefined
    // Lua LLM() uses the main model without an assistant message, so classify it as auxiliary.
    const jobType: ModelModeExtended = arg.revenantOperationContext
        ? getRevenantOperationJobType(arg.revenantOperationContext)
        : mode === 'model' && !arg.chatId
          ? 'otherAx'
          : mode

    // Message ids let main jobs recover into chat; auxiliary jobs use their own recovery path.
    const chatId = ensureRequestGenerationId(arg)

    const activeChat = arg.currentChar?.chats?.[getChatPage(arg.currentChar)]
    const characterId = arg.currentChar?.chaId
    const roomId = arg.revenantRoomId ?? activeChat?.id
    if (roomId && !arg.revenantRoomId) arg.revenantRoomId = roomId
    const workflowId = arg.revenantWorkflowId ?? getLocalRevenantWorkflow(characterId, roomId)?.workflowId
    const clientAction = arg.revenantClientAction
    return {
        job: {
            chatId,
            jobType,
            adapterKind: arg.revenantAdapterKind,
            characterId,
            roomId,
            operationContext: arg.revenantOperationContext,
            dispatchPolicy: arg.revenantDispatchPolicy,
            ...usageIdentity,
        },
        workflow: clientAction
            ? {
                  workflowId: clientAction.workflowId,
                  stepKey: clientAction.jobStepKey ?? `client-action:${clientAction.actionId}`.slice(0, 128),
                  executionId: clientAction.executionId,
                  clientAction: {
                      parentStepKey: clientAction.parentStepKey,
                      actionId: clientAction.actionId,
                  },
              }
            : workflowId
              ? {
                    workflowId,
                    stepKey: getRevenantWorkflowStepKey(jobType, arg.revenantOperationContext, chatId),
                    executionId: (arg.revenantStepExecutionId ??= createEntityId()),
                    dependency: arg.revenantWorkflowDependency,
                }
              : undefined,
        lifecycle: {
            onJobCreated: arg.onRevenantJobCreated,
            onJobRegistrationUnavailable: arg.onRevenantJobRegistrationUnavailable,
            onProviderStarted: arg.onRevenantProviderStarted,
            onTerminal: arg.onRevenantTerminal,
        },
    }
}

// Chunks hold full accumulated text, so the last first-key value is the final reply.
export async function collectStreamingText(
    stream: ReadableStream<{ [key: string]: string }>,
    onSnapshot?: (text: string) => void,
    signal?: AbortSignal,
): Promise<string> {
    const reader = stream.getReader()
    const cancel = () => {
        void reader.cancel(signal?.reason).catch(() => {})
    }
    if (signal?.aborted) cancel()
    else signal?.addEventListener('abort', cancel, { once: true })
    let lastChunk = ''
    try {
        while (true) {
            const { done, value } = await reader.read()
            signal?.throwIfAborted()
            if (done) return lastChunk
            const firstKey = Object.keys(value)[0]
            if (firstKey) {
                lastChunk = value[firstKey] ?? lastChunk
                onSnapshot?.(lastChunk)
            }
        }
    } finally {
        signal?.removeEventListener('abort', cancel)
        reader.releaseLock()
    }
}
