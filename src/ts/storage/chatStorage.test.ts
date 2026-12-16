import { chatKey } from '../../../shared/chatShape.mjs'
import { makeTestChat } from './__testChat'
import { afterEach, beforeEach, describe, test, expect, vi } from 'vitest'
import {
    chatToStub,
    stubToPlaceholder,
    convertStubsToPlaceholders,
    mergeHydratedChatWithMetadata,
    ensureChatHydrated,
    unloadInactiveChat,
    withChatCommitQueue,
    chatHydrationFailures,
    chatPreviews,
    loadChatPreview,
} from './chatStorage'
import type { Chat } from './chatTypes'
import {
    beginChatGenerationProjection,
    forgetDeletedChatState,
    getChatServerState,
    markChatWorkingCopyDirty,
    recordChatServerState,
} from './chatWorkingCopy'
import { isChatStub, type ChatStub } from './chatStub'

const storageMocks = vi.hoisted(() => ({ fetchChatState: vi.fn(), fetchChatTail: vi.fn() }))

vi.mock('./autoStorage', () => ({ forageStorage: { realStorage: storageMocks } }))

function deferChatFetch() {
    let resolve!: (state: { chat: Chat }) => void
    const promise = new Promise<{ chat: Chat }>(done => {
        resolve = done
    })
    storageMocks.fetchChatState.mockReturnValueOnce(promise)
    return (chat: Chat) => resolve({ chat })
}

beforeEach(() => {
    storageMocks.fetchChatState.mockReset()
    storageMocks.fetchChatTail.mockReset()
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
        callback(0)
        return 1
    })
})

afterEach(() => vi.unstubAllGlobals())

describe('chat metadata and placeholders', () => {
    test.each([
        [{ id: 'c1', name: 'x', _stub: true }, true],
        [{ id: 'c1', _stub: true, message: [{ role: 'user', data: 'hello' }] }, false],
        [{ _stub: 1 }, false],
        [{ _stub: 'true' }, false],
        [{ _stub: false }, false],
    ] as const)('recognizes metadata-only stubs: %j', (chat, expected) => {
        expect(isChatStub(chat)).toBe(expected)
    })

    test('restores a hydrated body without reverting merged metadata or deleted fields', () => {
        const local = makeTestChat({
            name: 'Old name',
            folderId: 'old-folder',
            modules: ['old-module'],
            message: [{ chatId: 'm1', role: 'user', data: 'Local body' }],
        })
        const merged = mergeHydratedChatWithMetadata(local, {
            id: local.id,
            name: 'Server rename',
            folderId: null,
            _stub: true,
        })
        expect(merged.message).toEqual(local.message)
        expect(merged.name).toBe('Server rename')
        expect(merged.folderId).toBeNull()
        expect(merged).not.toHaveProperty('modules')
        expect(merged).not.toHaveProperty('_stub')
        expect(merged).not.toHaveProperty('_placeholder')
        expect(local.modules).toEqual(['old-module'])
    })

    test('returns input untouched when already a stub', () => {
        const stub: ChatStub = { id: 'c1', name: 't', _stub: true }
        expect(chatToStub(stub)).toBe(stub)
    })

    test('marks placeholder for hydration', () => {
        const stub: ChatStub = { id: 'c1', name: 't', _stub: true }
        const placeholder = stubToPlaceholder(stub)
        expect(placeholder._placeholder).toBe(true)
        expect(placeholder.fmIndex).toBe(-1)
        expect(placeholder.message).toEqual([])
    })
})

describe('inactive chat release', () => {
    const chaId = 'inactive-owner'
    const chat = makeTestChat({
        folderId: 'folder',
        message: [{ chatId: 'msg', role: 'char', data: 'original' }],
    })
    afterEach(() => forgetDeletedChatState(chaId, chat.id))

    test('keeps the metadata and fetches the latest body when revisited', async () => {
        const owner = { chaId, chats: [structuredClone(chat)] }
        recordChatServerState(chaId, chat, 'v1')
        unloadInactiveChat(owner, chat.id)
        expect(owner.chats[0]).toEqual(stubToPlaceholder(chatToStub(chat)))
        expect(getChatServerState(chaId, chat.id)).toBeUndefined()

        const updated = { ...chat, note: 'updated' }
        storageMocks.fetchChatState.mockResolvedValueOnce({ chat: updated, etag: 'v2' })
        await ensureChatHydrated(owner, 0)
        expect(owner.chats[0]).toEqual(updated)
    })

    test.each(['untracked edit', 'dirty', 'generation', 'commit'])('retains a chat during %s', async reason => {
        const live = structuredClone(chat)
        const owner = { chaId, chats: [live] }
        recordChatServerState(chaId, chat, 'v1')
        if (reason === 'untracked edit') live.message[0].data = 'edited'
        if (reason === 'dirty') markChatWorkingCopyDirty(chaId, chat.id)
        if (reason === 'generation') beginChatGenerationProjection(chaId, chat, { messageChatId: 'next' })
        const unload = () => unloadInactiveChat(owner, chat.id)
        if (reason === 'commit') await withChatCommitQueue(chaId, chat.id, async () => unload())
        else unload()
        expect(owner.chats[0]).toBe(live)
        expect(getChatServerState(chaId, chat.id)?.chat).toEqual(chat)
    })
})

describe('chat body hydration failures', () => {
    const failureFor = (chatId = 'c1') => chatHydrationFailures.get(chatKey('character-1', chatId))

    test('records a missing body on 404 without replacing the placeholder', async () => {
        const placeholder = stubToPlaceholder({ id: 'c1', name: 't', _stub: true })
        const chats = [placeholder]
        storageMocks.fetchChatState.mockResolvedValue(null)

        await expect(ensureChatHydrated({ chaId: 'character-1', chats }, 0)).resolves.toBeNull()

        expect(chats[0]).toBe(placeholder)
        expect(chats[0]._placeholder).toBe(true)
        expect(failureFor()).toBe('missing')
    })

    test('records a request error, rethrows it, and preserves the placeholder', async () => {
        const placeholder = stubToPlaceholder({ id: 'c1', name: 't', _stub: true })
        const chats = [placeholder]
        const error = new Error('network unavailable')
        storageMocks.fetchChatState.mockRejectedValue(error)

        await expect(ensureChatHydrated({ chaId: 'character-1', chats }, 0)).rejects.toBe(error)

        expect(chats[0]).toBe(placeholder)
        expect(chats[0]._placeholder).toBe(true)
        expect(failureFor()).toBe('error')
    })

    test('clears failure when retry begins and removes it after successful hydration', async () => {
        const placeholder = stubToPlaceholder({ id: 'c1', name: 't', _stub: true })
        const chats = [placeholder]
        storageMocks.fetchChatState.mockResolvedValueOnce(null)
        await ensureChatHydrated({ chaId: 'character-1', chats }, 0)
        expect(failureFor()).toBe('missing')

        const resolveFetch = deferChatFetch()
        const hydrated = makeTestChat({ id: 'c1', message: [{ role: 'user', data: 'hello' }] })
        const retry = ensureChatHydrated({ chaId: 'character-1', chats }, 0)

        expect(failureFor()).toBeUndefined()
        resolveFetch(hydrated)
        await expect(retry).resolves.toBe(hydrated)
        expect(chats[0]).toBe(hydrated)
        expect(failureFor()).toBeUndefined()
    })

    test('keeps a tail preview only while the full chat is loading', async () => {
        const chats = [stubToPlaceholder({ id: 'c1', name: 't', _stub: true })]
        const resolveFetch = deferChatFetch()
        const tail = { messages: [{ chatId: 'm9', role: 'user', data: 'newest' }], offset: 8 }
        storageMocks.fetchChatTail.mockResolvedValue(tail)
        const preview = () => chatPreviews.get(chatKey('character-1', 'c1'))

        const pending = ensureChatHydrated({ chaId: 'character-1', chats }, 0)
        await expect(loadChatPreview('character-1', 'c1', 1)).resolves.toBe(true)
        expect(preview()).toEqual(tail)

        resolveFetch(makeTestChat({ id: 'c1' }))
        await pending
        expect(preview()).toBeUndefined()
        await expect(loadChatPreview('character-1', 'c1', 1)).resolves.toBe(false)
        expect(preview()).toBeUndefined()
    })

    test('skips a preview that already holds the whole chat', async () => {
        const chats = [stubToPlaceholder({ id: 'c1', name: 't', _stub: true })]
        const resolveFetch = deferChatFetch()
        storageMocks.fetchChatTail.mockResolvedValue({ messages: [], offset: 0 })
        const pending = ensureChatHydrated({ chaId: 'character-2', chats }, 0)

        await expect(loadChatPreview('character-2', 'c1', 30)).resolves.toBe(false)
        expect(chatPreviews.get(chatKey('character-2', 'c1'))).toBeUndefined()
        resolveFetch(makeTestChat())
        await pending
    })

    test('deduplicates concurrent requests for the same placeholder', async () => {
        const chats = [stubToPlaceholder({ id: 'c1', name: 't', _stub: true })]
        const resolveFetch = deferChatFetch()
        const hydrated = makeTestChat({ id: 'c1', message: [{ role: 'user', data: 'hello' }] })

        const first = ensureChatHydrated({ chaId: 'character-1', chats }, 0)
        const second = ensureChatHydrated({ chaId: 'character-1', chats }, 0)
        await expect.poll(() => storageMocks.fetchChatState).toHaveBeenCalledTimes(1)
        resolveFetch(hydrated)
        await expect(Promise.all([first, second])).resolves.toEqual([hydrated, hydrated])
    })

    test('applies the body to the live array when the chats array is replaced mid-fetch', async () => {
        const owner = {
            chaId: 'character-1',
            chats: [
                stubToPlaceholder({ id: 'c1', name: 't', _stub: true }),
                stubToPlaceholder({ id: 'c2', name: 'deleted', _stub: true }),
            ],
        }
        const resolveFetch = deferChatFetch()
        const hydrated = makeTestChat({ id: 'c1', message: [{ role: 'user', data: 'hello' }] })

        const pending = ensureChatHydrated(owner, 0)
        owner.chats = owner.chats.filter(chat => chat.id !== 'c2')
        resolveFetch(hydrated)

        await expect(pending).resolves.toBe(hydrated)
        expect(owner.chats[0]).toBe(hydrated)
    })
})

describe('chat → stub → placeholder → stub round-trip', () => {
    test.each([{}, { folderId: null }, { folderId: 'F1' }, { modules: null }, { lastDate: null }, { lastDate: 0 }])(
        'preserves absent, cleared, and populated metadata: %j',
        metadata => {
            const stub = chatToStub(makeTestChat(metadata))
            expect(chatToStub(stubToPlaceholder(stub))).toStrictEqual({
                id: 'c1',
                name: 'test',
                _stub: true,
                ...metadata,
            })
        },
    )
})

// A v1.4.x stub flag may coexist with a real body; preserve the body.
describe('hybrid corruption (chat with _stub:true + message)', () => {
    const hybridChat = (): Chat & ChatStub => ({
        message: [{ role: 'user', data: 'hello' }],
        note: 'old note',
        name: 'h',
        localLore: [
            {
                key: 'k',
                secondkey: '',
                insertorder: 0,
                comment: '',
                content: '',
                mode: 'normal',
                alwaysActive: false,
                selective: false,
            },
        ],
        id: 'c-hybrid',
        _stub: true,
    })

    test('chatToStub collapses hybrid down to a real stub (drops message)', () => {
        const result = chatToStub(hybridChat())
        expect(result._stub).toBe(true)
        expect('message' in result).toBe(false)
        expect('note' in result).toBe(false)
        expect('localLore' in result).toBe(false)
        expect(result.id).toBe('c-hybrid')
        expect(result.name).toBe('h')
    })

    test('convertStubsToPlaceholders keeps the hybrid body and drops the flag for good', () => {
        const [recovered] = convertStubsToPlaceholders([hybridChat()])
        // Resetting to a placeholder would discard the real messages.
        expect(recovered).not.toHaveProperty('_stub')
        expect(recovered.message.map(m => m.data)).toEqual(['hello'])
        expect(recovered.note).toBe('old note')
        expect(recovered.localLore.length).toBe(1)
        expect(chatToStub(recovered)).toEqual({ id: 'c-hybrid', name: 'h', _stub: true })
    })
})
