import type { Chat } from './database.svelte'
import { applyDelta, createDelta, valuesEqual as chatValuesEqual } from '../../../shared/guardedDelta.mjs'
import { reconcilePendingChanges } from './patchRebase'
import { chatKey, assertChatIdentity, chatMetadataFields, runtimeOnlyChatFields } from '../../../shared/chatShape.mjs'
import type { ChatSyncCursor } from './chatReadDelta'
import { cloneStoredValue as cloneChatValue } from './cloneStoredValue'

export { cloneChatValue }

export type ChatWorkingCopyTarget = {
    characterId: string
    chatId: string
}

export type ChatCommitSnapshot = ChatWorkingCopyTarget & {
    chat: Chat
    baseChat?: Chat
    expectedEtag?: string
    revision?: number
    changes: ReturnType<typeof createDelta>
    projection?: { messageChatId: string; userOwnedView: Chat }
}

type DirtyChat = ChatWorkingCopyTarget & {
    baseEtag?: string
    revision: number
    baseChat?: Chat
}

const dirtyChats = new Map<string, DirtyChat>()
const serverChats = new Map<string, { chat: Chat; etag?: string; sync?: ChatSyncCursor }>()
const syncAppliedChats = new WeakMap<object, Chat>()
let nextRevision = 1

/** Keep original preimages so a later fetch cannot hide a concurrent edit. */
export function markChatWorkingCopyDirty(characterId: string, chatId: string, currentServerEtag?: string) {
    if (!characterId || !chatId) return
    const { baseChat, expectedEtag } = getChatCommitBase(characterId, chatId, currentServerEtag)
    dirtyChats.set(chatKey(characterId, chatId), {
        characterId,
        chatId,
        baseChat,
        baseEtag: expectedEtag,
        revision: nextRevision++,
    })
}

export function isChatWorkingCopyDirty(characterId: string, chatId: string) {
    return dirtyChats.has(chatKey(characterId, chatId))
}

/** Streaming previews belong to the server; only local edits may be saved. */
export function shouldPersistTrackedChat(characterId: string, chat: Chat) {
    return chat.isStreaming !== true || isChatWorkingCopyDirty(characterId, chat.id)
}

export function listDirtyChatWorkingCopies(): ChatWorkingCopyTarget[] {
    return [...dirtyChats.values()].map(({ characterId, chatId }) => ({
        characterId,
        chatId,
    }))
}

export function getChatCommitBase(characterId: string, chatId: string, currentServerEtag?: string) {
    const key = chatKey(characterId, chatId)
    const dirty = dirtyChats.get(key)
    if (dirty) return { baseChat: dirty.baseChat, expectedEtag: dirty.baseEtag, revision: dirty.revision }
    const server = serverChats.get(key)
    return { baseChat: server?.chat, expectedEtag: server?.etag ?? currentServerEtag }
}

export function createChatCommitSnapshot(
    characterId: string,
    chat: Chat,
    currentServerEtag?: string,
): ChatCommitSnapshot {
    assertChatIdentity(chat, chat.id)
    const key = chatKey(characterId, chat.id)
    const projection = serverProjections.get(key)
    const { baseChat: base, expectedEtag, revision } = getChatCommitBase(characterId, chat.id, currentServerEtag)
    const baseChat = base ? (JSON.parse(JSON.stringify(base)) as Chat) : undefined
    let edited = JSON.parse(JSON.stringify(chat)) as Chat
    for (const field of runtimeOnlyChatFields) delete edited[field]
    let projectionSave: ChatCommitSnapshot['projection']
    if (projection && baseChat) {
        const userOwnedView = userOwnedProjectionView(edited, projection.ownedMessageIds)
        // A fetched server update must not turn an unchanged local field into an edit.
        edited = reconcilePendingChanges(projection.savedUserOwnedView, userOwnedView, baseChat, true).mergedValue
        projectionSave = { messageChatId: projection.messageChatId, userOwnedView }
    }
    return {
        characterId,
        chatId: chat.id,
        chat: edited,
        baseChat,
        projection: projectionSave,
        expectedEtag,
        ...(revision === undefined ? {} : { revision }),
        changes: createDelta(baseChat, edited, {
            ignoredRootKeys: [...runtimeOnlyChatFields, ...(baseChat ? chatMetadataFields : [])],
            ignoredMessageIds: [...(projection?.ownedMessageIds ?? [])],
        }),
    }
}

export function acknowledgeChatCommit(snapshot: ChatCommitSnapshot, committedEtag?: string) {
    recordChatServerState(snapshot.characterId, snapshot.chat, committedEtag)
    const key = chatKey(snapshot.characterId, snapshot.chatId)
    const projection = serverProjections.get(key)
    if (projection && snapshot.projection?.messageChatId === projection.messageChatId) {
        projection.savedUserOwnedView = snapshot.projection.userOwnedView
    }
    if (snapshot.revision == null) return
    const current = dirtyChats.get(key)
    if (current?.revision === snapshot.revision) {
        dirtyChats.delete(key)
    } else if (current && committedEtag) {
        dirtyChats.set(key, { ...current, baseEtag: committedEtag, baseChat: cloneChatValue(snapshot.chat) })
    }
}

function clearChatWorkingCopy(characterId: string, chatId: string) {
    dirtyChats.delete(chatKey(characterId, chatId))
}

export function rebaseChatWorkingCopy(characterId: string, chatId: string, baseEtag?: string) {
    const key = chatKey(characterId, chatId)
    const dirty = dirtyChats.get(key)
    const server = serverChats.get(key)
    if (dirty)
        dirtyChats.set(key, {
            ...dirty,
            baseEtag,
            baseChat: server?.etag === baseEtag ? server.chat : dirty.baseChat,
        })
}

export function recordChatServerState(characterId: string, chat: Chat, etag?: string, sync?: ChatSyncCursor) {
    return adoptChatServerState(characterId, cloneChatValue(chat), etag, sync)
}

/** Like recordChatServerState, but keeps `chat` itself; the caller must not touch it again. */
export function adoptChatServerState(characterId: string, chat: Chat, etag?: string, sync?: ChatSyncCursor) {
    const key = chatKey(characterId, chat.id)
    const state = { chat, etag, sync }
    serverChats.set(key, state)
    return state
}

export function getChatServerState(characterId: string, chatId: string) {
    return serverChats.get(chatKey(characterId, chatId))
}

/** Only discard a body that can be reconstructed exactly, even before edit tracking has run. */
export function releaseUnchangedChat(characterId: string, chat: Chat) {
    const key = chatKey(characterId, chat.id)
    if (chat.isStreaming || dirtyChats.has(key) || serverProjections.has(key)) return false
    const server = serverChats.get(key)
    if (!server?.etag || !chatValuesEqual(server.chat, chat)) return false
    return serverChats.delete(key)
}

/** Recreating this ID must send a creation delta. */
export function forgetDeletedChatState(characterId: string, chatId: string) {
    const key = chatKey(characterId, chatId)
    dirtyChats.delete(key)
    serverChats.delete(key)
    serverProjections.delete(key)
}

export function reconcileChatWorkingCopy(characterId: string, local: Chat, canonical: Chat, etag?: string): Chat {
    const key = chatKey(characterId, local.id)
    const dirty = dirtyChats.get(key)
    if (!dirty?.baseChat) return dirty ? local : canonical
    const { mergedValue, baseline } = reconcilePendingChanges(
        dirty.baseChat,
        JSON.parse(JSON.stringify(local)),
        canonical,
        true,
    )
    dirtyChats.set(key, { ...dirty, baseChat: baseline, baseEtag: etag })
    return mergedValue
}

export function pruneChatServerStates(hydratedTargets: ChatWorkingCopyTarget[]) {
    const retained = new Set(hydratedTargets.map(target => chatKey(target.characterId, target.chatId)))
    for (const key of serverChats.keys()) {
        if (!retained.has(key) && !dirtyChats.has(key)) serverChats.delete(key)
    }
}

export function discardAllChatWorkingCopies() {
    dirtyChats.clear()
}

export function markChatSyncApplied(chat: Chat) {
    syncAppliedChats.set(chat, cloneChatValue(chat))
}

/** Keep the marker until an actual edit; reactive replacement alone must not trigger autosave. */
export function consumeChatSyncApplied(chat: Chat) {
    const snapshot = syncAppliedChats.get(chat)
    if (!snapshot) return false
    if (chatValuesEqual(snapshot, chat)) return true
    syncAppliedChats.delete(chat)
    return false
}

type ChatGenerationProjection = {
    messageChatId: string
    rerollSnapshot?: {
        targetMessage?: { chatId?: string }
        trailingMessages?: Array<{ chatId?: string }>
    }
}

type ChatProjectionObservation = 'inactive' | 'projection' | 'edit'

type ServerProjection = {
    messageChatId: string
    ownedMessageIds: Set<string>
    baseUserOwnedView: Chat
    savedUserOwnedView: Chat
    observedUserOwnedView: Chat
    awaitingCanonical: boolean
}

const serverProjections = new Map<string, ServerProjection>()

function generationOwnedMessageIds(operation: ChatGenerationProjection) {
    return new Set(
        [
            operation.messageChatId,
            operation.rerollSnapshot?.targetMessage?.chatId,
            ...(operation.rerollSnapshot?.trailingMessages ?? []).map(message => message?.chatId),
        ].filter((id): id is string => !!id),
    )
}

export function prepareChatGenerationInput(
    input: Chat | undefined,
    preparedChat: Chat,
    operation: ChatGenerationProjection,
): Chat {
    if (!input) {
        // Normal sends have no trimmed history to restore. The commit snapshot strips runtime fields.
        return {
            ...preparedChat,
            message: preparedChat.message.filter(message => message.chatId !== operation.messageChatId),
        }
    }
    // Reroll history stays canonical until the generated response materializes.
    return applyDelta(
        input,
        createDelta(input, preparedChat, {
            ignoredRootKeys: runtimeOnlyChatFields,
            ignoredMessageIds: [...generationOwnedMessageIds(operation)],
        }),
    ) as Chat
}

function userOwnedProjectionView(chat: Chat, ownedMessageIds: Set<string>) {
    const view = cloneChatValue(chat)
    delete view.isStreaming
    delete view._placeholder
    view.message = (view.message ?? [])
        .filter(message => !message.chatId || !ownedMessageIds.has(message.chatId))
        .map(message => {
            delete message.isRecovering
            delete message.recoveryDisplayData
            return message
        })
    return view
}

export function beginChatGenerationProjection(
    characterId: string,
    baseChat: Chat,
    operation: ChatGenerationProjection,
) {
    if (!baseChat.id || !operation.messageChatId) return
    const key = chatKey(characterId, baseChat.id)
    const existing = serverProjections.get(key)
    if (existing?.messageChatId === operation.messageChatId) return
    const ownedMessageIds = generationOwnedMessageIds(operation)
    const userOwnedView = userOwnedProjectionView(baseChat, ownedMessageIds)
    serverProjections.set(key, {
        messageChatId: operation.messageChatId,
        ownedMessageIds,
        baseUserOwnedView: userOwnedView,
        savedUserOwnedView: userOwnedView,
        observedUserOwnedView: userOwnedView,
        awaitingCanonical: false,
    })
}

export function observeChatGenerationProjection(characterId: string, chat: Chat): ChatProjectionObservation {
    if (!chat.id) return 'inactive'
    const projection = serverProjections.get(chatKey(characterId, chat.id))
    if (!projection) return 'inactive'
    const nextView = userOwnedProjectionView(chat, projection.ownedMessageIds)
    if (chatValuesEqual(nextView, projection.observedUserOwnedView)) return 'projection'
    projection.observedUserOwnedView = nextView
    return 'edit'
}

export function endChatGenerationProjection(characterId: string, chatId: string) {
    serverProjections.delete(chatKey(characterId, chatId))
}

export function discardAllChatGenerationProjections() {
    serverProjections.clear()
}

export function awaitChatGenerationCanonical(characterId: string, chatId: string) {
    const projection = serverProjections.get(chatKey(characterId, chatId))
    if (projection) projection.awaitingCanonical = true
}

export function isChatGenerationProjectionActive(characterId: string, chatId: string) {
    return serverProjections.has(chatKey(characterId, chatId))
}

export function canApplyChatGenerationCanonical(characterId: string, chatId: string, terminalCanonical: boolean) {
    const projection = serverProjections.get(chatKey(characterId, chatId))
    return !projection || (projection.awaitingCanonical && terminalCanonical)
}

export function acknowledgeProjectionOnlyChatConflict(characterId: string, chat: Chat) {
    const projection = serverProjections.get(chatKey(characterId, chat.id))
    if (!projection) return false
    const hasLocalEdits = !chatValuesEqual(
        userOwnedProjectionView(chat, projection.ownedMessageIds),
        projection.baseUserOwnedView,
    )
    if (hasLocalEdits) return false
    clearChatWorkingCopy(characterId, chat.id)
    return true
}

export function resolveChatGenerationCanonical(
    characterId: string,
    localChat: Chat,
    canonicalChat: Chat,
    canonicalEtag?: string,
): Chat {
    const key = chatKey(characterId, canonicalChat.id)
    const projection = serverProjections.get(key)
    if (!projection?.awaitingCanonical || localChat.id !== canonicalChat.id) {
        return canonicalChat
    }

    const localView = userOwnedProjectionView(localChat, projection.ownedMessageIds)
    serverProjections.delete(key)
    if (chatValuesEqual(localView, projection.baseUserOwnedView)) {
        clearChatWorkingCopy(characterId, canonicalChat.id)
        return canonicalChat
    }

    const dirty = dirtyChats.get(key)
    const { mergedValue, baseline } = reconcilePendingChanges(
        projection.baseUserOwnedView,
        localView,
        canonicalChat,
        true,
    )
    if (dirty) dirtyChats.set(key, { ...dirty, baseChat: baseline, baseEtag: canonicalEtag })
    return mergedValue
}
