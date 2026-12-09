import { afterEach, beforeEach, describe, test, expect, vi } from 'vitest'
import {
    chatToStub,
    stubToPlaceholder,
    convertStubsToPlaceholders,
    mergeHydratedChatWithMetadata,
    ensureChatHydrated,
    chatHydrationFailures,
    chatHydrationKey,
    chatPreviews,
    loadChatPreview,
} from './chatStorage'

const storageMocks = vi.hoisted(() => ({ fetchChatState: vi.fn(), fetchChatTail: vi.fn() }))

vi.mock('./autoStorage', () => ({ forageStorage: { realStorage: storageMocks } }))

type Chat = any
type ChatStub = any

// The server uses key presence to distinguish cleared fields from absent ones.
// Both converters must preserve that distinction through a round trip.

const blankChat = (overrides: Partial<Chat> = {}): Chat => ({
    message: [],
    note: '',
    name: 'test',
    localLore: [],
    id: 'c1',
    ...overrides,
})

beforeEach(() => {
    storageMocks.fetchChatState.mockReset()
    storageMocks.fetchChatTail.mockReset()
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
        callback(0)
        return 1
    })
})

afterEach(() => vi.unstubAllGlobals())

describe('chatToStub', () => {
    test('restores a hydrated body without reverting merged metadata or deleted fields', () => {
        const local = blankChat({
            name: 'Old name', folderId: 'old-folder', modules: ['old-module'],
            message: [{ chatId: 'm1', role: 'user', data: 'Local body' }],
        })
        const merged = mergeHydratedChatWithMetadata(local, {
            id: local.id, name: 'Server rename', folderId: null, _stub: true,
        })
        expect(merged.message).toEqual(local.message)
        expect(merged.name).toBe('Server rename')
        expect(merged.folderId).toBeNull()
        expect(merged).not.toHaveProperty('modules')
        expect(merged).not.toHaveProperty('_stub')
        expect(merged).not.toHaveProperty('_placeholder')
        expect(local.modules).toEqual(['old-module'])
    })

    test('same key-presence semantics applies to lastDate', () => {
        expect('lastDate' in chatToStub(blankChat({ lastDate: null as any }))).toBe(true)
        expect('lastDate' in chatToStub(blankChat({ lastDate: 0 }))).toBe(true)
        expect('lastDate' in chatToStub(blankChat())).toBe(false)
    })

    test('returns input untouched when already a stub', () => {
        const stub: ChatStub = { id: 'c1', name: 't', _stub: true }
        expect(chatToStub(stub)).toBe(stub)
    })
})

describe('stubToPlaceholder', () => {
    test('marks placeholder for hydration', () => {
        const stub: ChatStub = { id: 'c1', name: 't', _stub: true }
        const placeholder = stubToPlaceholder(stub)
        expect(placeholder._placeholder).toBe(true)
        expect(placeholder.fmIndex).toBe(-1)
        expect(placeholder.message).toEqual([])
    })

})

describe('chat body hydration failures', () => {
    const failureFor = (chatId = 'c1') =>
        chatHydrationFailures.get(chatHydrationKey('character-1', chatId))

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

        let resolveFetch!: (chat: Chat) => void
        storageMocks.fetchChatState.mockImplementationOnce(() => new Promise(resolve => {
            resolveFetch = chat => resolve({ chat })
        }))
        const hydrated = blankChat({ id: 'c1', message: [{ role: 'user', data: 'hello' }] })
        const retry = ensureChatHydrated({ chaId: 'character-1', chats }, 0)

        expect(failureFor()).toBeUndefined()
        await expect.poll(() => resolveFetch).toBeDefined()
        resolveFetch(hydrated)
        await expect(retry).resolves.toBe(hydrated)
        expect(chats[0]).toBe(hydrated)
        expect(failureFor()).toBeUndefined()
    })

    test('keeps a tail preview only while the full chat is loading', async () => {
        const chats = [stubToPlaceholder({ id: 'c1', name: 't', _stub: true })]
        let resolveFetch!: (chat: Chat) => void
        storageMocks.fetchChatState.mockImplementationOnce(() => new Promise(resolve => {
            resolveFetch = chat => resolve({ chat })
        }))
        const tail = { messages: [{ chatId: 'm9', role: 'user', data: 'newest' }], offset: 8 }
        storageMocks.fetchChatTail.mockResolvedValue(tail)
        const preview = () => chatPreviews.get(chatHydrationKey('character-1', 'c1'))

        const pending = ensureChatHydrated({ chaId: 'character-1', chats }, 0)
        await expect(loadChatPreview('character-1', 'c1', 1)).resolves.toBe(true)
        expect(preview()).toEqual(tail)

        await expect.poll(() => resolveFetch).toBeDefined()
        resolveFetch(blankChat({ id: 'c1' }))
        await pending
        expect(preview()).toBeUndefined()
        await expect(loadChatPreview('character-1', 'c1', 1)).resolves.toBe(false)
        expect(preview()).toBeUndefined()
    })

    test('skips a preview that already holds the whole chat', async () => {
        const chats = [stubToPlaceholder({ id: 'c1', name: 't', _stub: true })]
        storageMocks.fetchChatState.mockReturnValueOnce(new Promise(() => {}))
        storageMocks.fetchChatTail.mockResolvedValue({ messages: [], offset: 0 })
        void ensureChatHydrated({ chaId: 'character-2', chats }, 0)

        await expect(loadChatPreview('character-2', 'c1', 30)).resolves.toBe(false)
        expect(chatPreviews.get(chatHydrationKey('character-2', 'c1'))).toBeUndefined()
    })

    test('deduplicates concurrent requests for the same placeholder', async () => {
        const chats = [stubToPlaceholder({ id: 'c1', name: 't', _stub: true })]
        let resolveFetch!: (chat: Chat) => void
        storageMocks.fetchChatState.mockImplementationOnce(() => new Promise(resolve => {
            resolveFetch = chat => resolve({ chat })
        }))
        const hydrated = blankChat({ id: 'c1', message: [{ role: 'user', data: 'hello' }] })

        const first = ensureChatHydrated({ chaId: 'character-1', chats }, 0)
        const second = ensureChatHydrated({ chaId: 'character-1', chats }, 0)
        await expect.poll(() => storageMocks.fetchChatState).toHaveBeenCalledTimes(1)
        resolveFetch(hydrated)
        await expect(Promise.all([first, second])).resolves.toEqual([hydrated, hydrated])
    })

    test('applies the body to the live array when the chats array is replaced mid-fetch', async () => {
        const owner = { chaId: 'character-1', chats: [
            stubToPlaceholder({ id: 'c1', name: 't', _stub: true }),
            stubToPlaceholder({ id: 'c2', name: 'deleted', _stub: true }),
        ] }
        let resolveFetch!: (chat: Chat) => void
        storageMocks.fetchChatState.mockImplementationOnce(() => new Promise(resolve => {
            resolveFetch = chat => resolve({ chat })
        }))
        const hydrated = blankChat({ id: 'c1', message: [{ role: 'user', data: 'hello' }] })

        const pending = ensureChatHydrated(owner, 0)
        owner.chats = owner.chats.filter(chat => chat.id !== 'c2')
        await expect.poll(() => resolveFetch).toBeDefined()
        resolveFetch(hydrated)

        await expect(pending).resolves.toBe(hydrated)
        expect(owner.chats[0]).toBe(hydrated)
    })
})

describe('chat → stub → placeholder → stub round-trip', () => {
    test('null folderId survives the full round-trip', () => {
        const original = blankChat({ folderId: null as any })
        const stub1 = chatToStub(original)
        const placeholder = stubToPlaceholder({ ...stub1, _stub: true })
        const stub2 = chatToStub(placeholder)
        expect('folderId' in stub2).toBe(true)
        expect(stub2.folderId).toBeNull()
    })

    test('null modules survives the full round-trip', () => {
        const original = blankChat({ modules: null as any })
        const stub1 = chatToStub(original)
        const placeholder = stubToPlaceholder({ ...stub1, _stub: true })
        const stub2 = chatToStub(placeholder)
        expect('modules' in stub2).toBe(true)
        expect(stub2.modules).toBeNull()
    })

    test('absent folderId stays absent through the round-trip', () => {
        const original = blankChat()
        const stub1 = chatToStub(original)
        const placeholder = stubToPlaceholder({ ...stub1, _stub: true })
        const stub2 = chatToStub(placeholder)
        expect('folderId' in stub2).toBe(false)
    })

    test('non-null folderId survives the round-trip unchanged', () => {
        const original = blankChat({ folderId: 'F1' })
        const stub1 = chatToStub(original)
        const placeholder = stubToPlaceholder({ ...stub1, _stub: true })
        const stub2 = chatToStub(placeholder)
        expect(stub2.folderId).toBe('F1')
    })
})

// A v1.4.x stub flag may coexist with a real body; preserve the body.
describe('hybrid corruption (chat with _stub:true + message)', () => {
    const hybridChat = (overrides: any = {}): any => ({
        message: [{ role: 'user', data: 'hello' }],
        note: 'old note',
        name: 'h',
        localLore: [{ key: 'k' }],
        id: 'c-hybrid',
        _stub: true,
        ...overrides,
    })

    test('chatToStub collapses hybrid down to a real stub (drops message)', () => {
        const result = chatToStub(hybridChat()) as any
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
        expect((recovered as any)._stub).toBeUndefined()
        expect(recovered.message.map((m: any) => m.data)).toEqual(['hello'])
        expect(recovered.note).toBe('old note')
        expect(recovered.localLore.length).toBe(1)
        expect(chatToStub(recovered)).toEqual({ id: 'c-hybrid', name: 'h', _stub: true })
    })
})
