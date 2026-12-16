import { forageStorage } from './autoStorage'
import type { Chat, ChatStub, ChatOrStub, Message } from './database.svelte'
import { isChatStub } from './chatStub'
import { tick } from 'svelte'
import { SvelteMap } from 'svelte/reactivity'
import { DeltaSave } from './deltaSave'
import {
    chatKey,
    chatToStub as toChatStub,
    optionalChatMetadataFields,
    chatMetadataFields,
    runtimeOnlyChatFields,
} from '../../../shared/chatShape.mjs'
import { createDelta } from '../../../shared/guardedDelta.mjs'
import { ConflictError } from './storageRequest'
import { mergeWithConflictChoices } from './patchRebase'
import { chooseSaveConflict } from './saveConflict.svelte'
import {
    acknowledgeChatCommit,
    cloneChatValue,
    createChatCommitSnapshot as createWorkingCopyCommitSnapshot,
    isChatWorkingCopyDirty,
    getChatServerState,
    getChatCommitBase,
    adoptChatServerState,
    recordChatServerState,
    releaseUnchangedChat,
    shouldPersistTrackedChat,
    markChatWorkingCopyDirty,
    rebaseChatWorkingCopy,
    type ChatCommitSnapshot,
} from './chatWorkingCopy'

export function stubToPlaceholder(stub: ChatStub): Chat {
    const placeholder: Chat = {
        message: [],
        note: '',
        name: stub.name,
        localLore: [],
        id: stub.id,
        fmIndex: -1,
        _placeholder: true,
    }
    for (const field of optionalChatMetadataFields) {
        if (field in stub) placeholder[field] = stub[field]
    }
    return placeholder
}

export function chatToStub(chat: Chat | ChatStub): ChatStub {
    return toChatStub(chat) as ChatStub
}

export function mergeHydratedChatWithMetadata(chat: Chat, metadata: Chat | ChatStub): Chat {
    const merged: Chat & { _stub?: boolean } = { ...chat }
    for (const key of Object.keys(chatToStub(chat))) delete merged[key]
    Object.assign(merged, chatToStub(metadata))
    delete merged._stub
    delete merged._placeholder
    return merged
}

/** Keep full messages even if a malformed chat also carries the stub flag. */
export function convertStubsToPlaceholders(chats: ChatOrStub[]): Chat[] {
    return chats.map(c => {
        if (!c) return c as Chat
        if ('_stub' in c && c._stub === true && 'message' in c && Array.isArray(c.message)) {
            const { _stub: _drop, ...rest } = c
            return rest as Chat
        }
        return isChatStub(c) ? stubToPlaceholder(c) : (c as Chat)
    })
}

export type ChatHydrationFailure = 'missing' | 'error'

const hydrationFailures = new SvelteMap<string, ChatHydrationFailure>()
export const chatHydrationFailures: ReadonlyMap<string, ChatHydrationFailure> = hydrationFailures

function setChatHydrationFailure(key: string, failure: ChatHydrationFailure | null): void {
    if (failure) hydrationFailures.set(key, failure)
    else hydrationFailures.delete(key)
}

// Suppress dirty tracking until hydration and its reactive updates finish.
const hydrationInFlight = new Set<string>()

const hydrationPromises = new Map<string, Promise<Chat | null>>()

export type ChatPreview = { messages: Message[]; offset: number }

const previews = new SvelteMap<string, ChatPreview>()
export const chatPreviews: ReadonlyMap<string, ChatPreview> = previews

/** Shows the newest messages while the full chat loads; resolves whether a preview is shown. */
export async function loadChatPreview(chaId: string, chatId: string, count: number): Promise<boolean> {
    const key = chatKey(chaId, chatId)
    if (!hydrationInFlight.has(key)) return false
    const tail = await forageStorage.realStorage.fetchChatTail(chaId, chatId, count).catch(() => null)
    // A tail covering the whole chat is no faster than the full read.
    if (!tail || tail.offset === 0 || !hydrationInFlight.has(key)) return false
    previews.set(key, tail)
    return true
}
export type FetchedChatState = {
    etag?: string
    isCurrent: () => boolean
}

const fetchedChats = new WeakMap<Chat, FetchedChatState>()
const chatSaveQueues = new Map<string, Promise<unknown>>()
const chatDeltaSaves = new Map<string, DeltaSave<ChatCommitSnapshot, { etag: string }>>()

function chatDeltaSave(chaId: string, chatId: string) {
    const key = chatKey(chaId, chatId)
    let save = chatDeltaSaves.get(key)
    if (!save) {
        save = new DeltaSave(
            request => forageStorage.realStorage.patchChatContent(chaId, chatId, request),
            (snapshot, result) => acknowledgeChatCommit(snapshot, result.etag),
        )
        chatDeltaSaves.set(key, save)
    }
    return save
}

export function discardPendingChatSaves() {
    for (const save of chatDeltaSaves.values()) save.clear()
    chatDeltaSaves.clear()
}

async function queueChatSave<T>(key: string, save: () => Promise<T>): Promise<T> {
    const previous = chatSaveQueues.get(key)
    const queued = (previous ? previous.catch(() => {}) : Promise.resolve()).then(save)
    chatSaveQueues.set(key, queued)
    try {
        return await queued
    } finally {
        if (chatSaveQueues.get(key) === queued) {
            chatSaveQueues.delete(key)
            if (!chatDeltaSaves.get(key)?.hasPending) chatDeltaSaves.delete(key)
        }
    }
}

export function withChatCommitQueue<T>(chaId: string, chatId: string, commit: () => Promise<T>): Promise<T> {
    const key = chatKey(chaId, chatId)
    // Capture only earlier reads. A later hydration waits for this commit.
    const hydration = hydrationPromises.get(key)
    return queueChatSave(key, async () => {
        if (hydration) await hydration
        await chatDeltaSave(chaId, chatId).flush()
        return commit()
    })
}

export async function fetchChatFromServer(chaId: string, chatId: string): Promise<Chat | null> {
    let baseline = getChatServerState(chaId, chatId)
    const state = await forageStorage.realStorage.fetchChatState(chaId, chatId, baseline)
    if (state) {
        // Keep a newer baseline accepted from a save or another read.
        if (baseline === getChatServerState(chaId, chatId)) {
            // The storage layer hands over a private baseline copy, so it needs no second clone.
            baseline = state.baseline
                ? adoptChatServerState(chaId, state.baseline, state.etag, state.sync)
                : recordChatServerState(chaId, state.chat, state.etag, state.sync)
        }
        fetchedChats.set(state.chat, {
            etag: state.etag,
            isCurrent: () => baseline === getChatServerState(chaId, chatId),
        })
    }
    return state?.chat ?? null
}

export function getFetchedChatState(chat: Chat) {
    return fetchedChats.get(chat)
}

export async function saveChatToServer(
    chaId: string,
    chatId: string,
    chat: Chat,
    options?: { getChat?: () => Chat | undefined; tracked?: boolean },
): Promise<void> {
    if (chat.id !== chatId) {
        throw new Error('Chat save target does not match the payload id')
    }
    const key = chatKey(chaId, chatId)
    await queueChatSave(key, async () => {
        const getChat = options?.getChat ?? (() => chat)
        while (true) {
            const current = getChat()
            if (!current || current._placeholder) return
            try {
                await chatDeltaSave(chaId, chatId).flush()
                const latest = getChat()
                if (!latest || latest._placeholder) return
                if (latest.id !== chatId) throw new Error('Chat save target does not match the payload id')
                if (options?.tracked && !shouldPersistTrackedChat(chaId, latest)) return
                await saveChatCommitToServer(createChatCommitSnapshot(chaId, latest))
                return
            } catch (error) {
                if (!(error instanceof ConflictError)) throw error
                const local = getChat()
                if (!local || local._placeholder) throw error
                const snapshot = createChatCommitSnapshot(chaId, local)
                const before = cloneChatValue(local)
                const fetched = await forageStorage.realStorage.fetchChatState(chaId, chatId)
                if (!fetched) throw error
                const canonical = fetched.baseline ?? fetched.chat
                const resolved = await chooseSaveConflict(snapshot.baseChat, snapshot.changes, canonical, local.name)
                const live = getChat()
                if (!live || live._placeholder) return
                // Replay only edits made during the fetch or dialog, including edits not yet tracked.
                const merged = mergeWithConflictChoices(before, cloneChatValue(live), resolved, () => 'local')
                recordChatServerState(chaId, canonical, fetched.etag, fetched.sync)
                rebaseChatWorkingCopy(chaId, chatId, fetched.etag)
                const excluded = new Set([...chatMetadataFields, ...runtimeOnlyChatFields])
                for (const field of new Set([...Object.keys(live), ...Object.keys(merged)])) {
                    if (excluded.has(field)) continue
                    if (Object.hasOwn(merged, field)) live[field] = merged[field]
                    else delete live[field]
                }
                markChatWorkingCopyDirty(chaId, chatId, fetched.etag)
                await tick()
            }
        }
    })
}

// Flush before replacing the live chat with the temporary reroll branch.
export async function flushDirtyChatToServer(chaId: string, chat: Chat): Promise<boolean> {
    if (!isChatWorkingCopyDirty(chaId, chat.id)) return false
    await saveChatToServer(chaId, chat.id, chat)
    return true
}

function createChatCommitSnapshot(chaId: string, chat: Chat): ChatCommitSnapshot {
    return createWorkingCopyCommitSnapshot(chaId, chat, getChatServerEtag(chaId, chat.id))
}

export async function prepareGenerationCommit(characterId: string, chat: Chat) {
    const cached = getChatCommitBase(characterId, chat.id)
    if (!cached.baseChat || !cached.expectedEtag) {
        // Without a known revision, only a matching history plus local appends is safe.
        const state = await forageStorage.realStorage.fetchChatState(characterId, chat.id)
        if (!state?.etag) return null
        const base = state.baseline ?? state.chat
        const prefix = { ...chat, message: chat.message.slice(0, base.message.length) }
        if (createDelta(base, prefix, { ignoredRootKeys: [...chatMetadataFields, ...runtimeOnlyChatFields] }).length) {
            return null
        }
        recordChatServerState(characterId, base, state.etag, state.sync)
        rebaseChatWorkingCopy(characterId, chat.id, state.etag)
    }
    const snapshot = createChatCommitSnapshot(characterId, chat)
    if (!snapshot.baseChat || !snapshot.expectedEtag) return null
    return { ...snapshot, expectedEtag: snapshot.expectedEtag }
}

async function saveChatCommitToServer(snapshot: ChatCommitSnapshot): Promise<void> {
    if (snapshot.changes.length === 0) {
        acknowledgeChatCommit(snapshot, snapshot.expectedEtag)
        return
    }
    await chatDeltaSave(snapshot.characterId, snapshot.chatId).save({ changes: snapshot.changes }, snapshot)
}

export function getChatServerEtag(chaId: string, chatId: string): string | undefined {
    return forageStorage.realStorage.getChatEtag(chaId, chatId)
}

export function setChatServerEtag(chaId: string, chatId: string, etag: string): void {
    forageStorage.realStorage.setChatEtag(chaId, chatId, etag)
}

export function isHydrating(chaId: string, chatId: string): boolean {
    return hydrationInFlight.has(chatKey(chaId, chatId))
}

type ChatOwner = { chaId: string; chats: Chat[] }

export function unloadInactiveChat(character: ChatOwner, chatId: string) {
    const key = chatKey(character.chaId, chatId)
    if (hydrationInFlight.has(key) || chatSaveQueues.has(key) || chatDeltaSaves.get(key)?.hasPending) return
    const index = character.chats.findIndex(chat => chat.id === chatId)
    const chat = character.chats[index]
    if (!chat || chat._placeholder || !releaseUnchangedChat(character.chaId, chat)) return
    character.chats[index] = stubToPlaceholder(chatToStub(chat))
}

export async function ensureChatHydrated(character: ChatOwner, index: number): Promise<Chat | null> {
    const { chaId } = character
    const slot = character.chats[index]
    if (!slot) return null
    if (!slot._placeholder) return slot

    const chatId = slot.id
    if (!chatId) return null
    const key = chatKey(chaId, chatId)

    const existing = hydrationPromises.get(key)
    if (existing) return existing

    setChatHydrationFailure(key, null)

    const promise = (async () => {
        hydrationInFlight.add(key)
        try {
            const pending = chatSaveQueues.get(key)
            if (pending) await pending.catch(() => {})
            const full = await fetchChatFromServer(chaId, chatId).catch(error => {
                setChatHydrationFailure(key, 'error')
                throw error
            })
            if (!full) {
                setChatHydrationFailure(key, 'missing')
                console.error(`[chatStorage] hydrate failed: chat not found on server (${key})`)
                return null
            }

            await new Promise<void>(r => requestAnimationFrame(() => r()))

            // Resolve against the live array: deleting or moving a chat replaces it.
            const chats = character.chats
            const currentIndex = chats.findIndex(chat => chat?.id === chatId)
            if (currentIndex === -1) {
                console.warn(`[chatStorage] hydrate skipped: chat removed before apply (${key})`)
                return null
            }

            const currentSlot = chats[currentIndex]
            if (!currentSlot?._placeholder) {
                return currentSlot
            }

            chats[currentIndex] = full

            // Keep suppression through Svelte's next update.
            await tick()
            return full
        } finally {
            hydrationInFlight.delete(key)
            hydrationPromises.delete(key)
            previews.delete(key)
        }
    })()

    hydrationPromises.set(key, promise)
    return promise
}
