// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { applyDelta } from '../../shared/guardedDelta.mjs'
import { discardPendingChatSaves, fetchChatFromServer, saveChatToServer } from './storage/chatStorage'
import { discardAllChatWorkingCopies } from './storage/chatWorkingCopy'
import { startSyncReceiver } from './syncReceiver.svelte'
import { inlayCompressionState } from './media/inlayCompression.svelte'

const state = vi.hoisted(() => ({
    chat: undefined as any,
    etag: 0,
    bootstrapRevision: 1 as number | null,
    fetchChatState: vi.fn(),
    getChatEtag: vi.fn(),
    patchChatContent: vi.fn(),
    reconcileServerDatabase: vi.fn(),
    socketInstances: [] as any[],
}))
const idleCompressionStatus = {
    running: false,
    current: 0,
    total: 0,
    compressed: 0,
    skipped: 0,
    totalSaved: 0,
    error: null,
}

vi.mock('./storage/autoStorage', () => ({
    forageStorage: {
        createAuth: vi.fn(async () => 'auth'),
        getBootstrapRevision: () => state.bootstrapRevision,
        realStorage: {
            fetchChatState: state.fetchChatState,
            getChatEtag: state.getChatEtag,
            patchChatContent: state.patchChatContent,
        },
    },
}))
vi.mock('./storage/database.svelte', () => ({ isChatStub: () => false }))
vi.mock('./storage/nodeStorage', () => ({ getSyncClientId: () => 'client' }))
vi.mock('./sync/databaseSync', () => ({
    reconcileServerDatabase: state.reconcileServerDatabase,
    syncChatKey: (characterId: string, chatId: string) => `${characterId}\u0000${chatId}`,
}))
vi.mock('./bookmarks/bookmarkService.svelte', () => ({ refreshBookmarkCatalog: vi.fn() }))
vi.mock('./clipboard/keiClipboard.svelte', () => ({ refreshKeiClipboard: vi.fn() }))
vi.mock('./process/revenant/jobStatus', () => ({ finishRevenantWorkflowRequestStatuses: vi.fn() }))
vi.mock('./process/revenant/workflow', () => ({
    emitRevenantWorkflowSyncReady: vi.fn(),
    emitRevenantWorkflowUpdate: vi.fn(),
}))

class MockWebSocket {
    onmessage: ((event: MessageEvent) => void) | null = null
    onclose: (() => void) | null = null

    constructor() {
        state.socketInstances.push(this)
    }

    close() {}

    receive(data: unknown) {
        this.onmessage?.({ data: JSON.stringify(data) } as MessageEvent)
    }
}

beforeEach(() => {
    state.chat = {
        id: 'room',
        name: 'Room',
        note: '',
        localLore: [{
            key: 'saved lore', secondkey: '', insertorder: 1000, comment: '', content: 'before',
            mode: 'normal', alwaysActive: false, selective: false,
        }],
        message: [{ chatId: 'message', role: 'user', data: 'hello' }],
    }
    state.etag = 0
    state.bootstrapRevision = 1
    state.socketInstances.length = 0
    state.fetchChatState.mockReset().mockImplementation(async () => ({
        chat: structuredClone(state.chat),
        etag: `etag-${state.etag}`,
    }))
    state.getChatEtag.mockReset().mockImplementation(() => `etag-${state.etag}`)
    state.patchChatContent.mockReset().mockImplementation(async (_characterId, _index, _chatId, request) => {
        state.chat = applyDelta(state.chat, request.changes)
        state.etag++
        return { etag: `etag-${state.etag}` }
    })
    state.reconcileServerDatabase.mockReset().mockResolvedValue(undefined)
    Object.assign(inlayCompressionState, {
        requesting: false,
        running: false,
        current: 0,
        total: 0,
        compressed: 0,
        skipped: 0,
        totalSaved: 0,
        error: null,
    })
    discardPendingChatSaves()
    discardAllChatWorkingCopies()
    vi.stubGlobal('WebSocket', MockWebSocket)
    vi.stubGlobal('fetch', vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ ...idleCompressionStatus }),
    } as Response)))
})

afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

it('saves lorebook edits without reconciling, while external invalidations still reconcile', async () => {
    vi.useFakeTimers()
    const stop = startSyncReceiver()
    try {
        await expect.poll(() => state.socketInstances).toHaveLength(1)
        const live = await fetchChatFromServer('character', 0, 'room')
        expect(live).not.toBeNull()

        const lore = live!.localLore[0]
        lore.content = 'after'
        await saveChatToServer('character', 0, 'room', live!)

        expect(state.chat.localLore[0].content).toBe('after')
        expect(state.fetchChatState).toHaveBeenCalledTimes(1)
        await vi.runAllTimersAsync()
        expect(state.reconcileServerDatabase).not.toHaveBeenCalled()

        state.socketInstances[0].receive({
            type: 'database-invalidated',
            chats: [{ characterId: 'character', chatId: 'room' }],
        })
        await vi.runAllTimersAsync()

        expect(state.reconcileServerDatabase).toHaveBeenCalledOnce()
        expect(state.reconcileServerDatabase).toHaveBeenCalledWith(
            new Set(['character\u0000room']), false, new Set(),
            { entities: [], reconnect: false },
        )
    } finally {
        stop()
    }
})

it('keeps a pushed compression status over an older status snapshot', async () => {
    let resolveStatus!: (response: Response) => void
    const statusFetch = vi.fn(() => new Promise<Response>(resolve => {
        resolveStatus = resolve
    }))
    vi.stubGlobal('fetch', statusFetch)
    const idle = { running: false, current: 0, total: 0, compressed: 0, skipped: 0, totalSaved: 0, error: null }

    const stop = startSyncReceiver()
    try {
        await expect.poll(() => state.socketInstances).toHaveLength(1)
        const socket = state.socketInstances[0]
        socket.receive({ type: 'sync-ready', revision: state.bootstrapRevision! })
        await expect.poll(() => statusFetch).toHaveBeenCalledWith('/api/inlays/compress/status')

        socket.receive({ type: 'inlay-compression-updated', ...idle, running: true, current: 3, total: 8 })
        resolveStatus({ ok: true, status: 200, json: async () => idle } as Response)
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(inlayCompressionState).toMatchObject({ running: true, current: 3, total: 8 })

        socket.receive({ type: 'inlay-compression-updated', ...idle, current: 8, total: 8, compressed: 6 })
        expect(inlayCompressionState).toMatchObject({ running: false, compressed: 6 })
    } finally {
        stop()
    }
})

it('refreshes all entities on reconnect when the server bootstrap revision changed', async () => {
    vi.useFakeTimers()
    state.bootstrapRevision = 12
    const stop = startSyncReceiver()
    try {
        await expect.poll(() => state.socketInstances).toHaveLength(1)
        state.socketInstances[0].receive({ type: 'sync-ready', revision: 13 })
        await vi.runAllTimersAsync()

        expect(state.reconcileServerDatabase).toHaveBeenCalledOnce()
        expect(state.reconcileServerDatabase).toHaveBeenCalledWith(
            new Set(), false, new Set(), { entities: undefined, reconnect: true },
        )
    } finally {
        stop()
    }
})

it('skips the entity refresh on reconnect when the server bootstrap revision matches', async () => {
    vi.useFakeTimers()
    const stop = startSyncReceiver()
    try {
        await expect.poll(() => state.socketInstances).toHaveLength(1)
        state.socketInstances[0].receive({ type: 'sync-ready', revision: state.bootstrapRevision })
        await vi.runAllTimersAsync()

        expect(state.reconcileServerDatabase).not.toHaveBeenCalled()
    } finally {
        stop()
    }
})

it('passes native entity invalidations through as a scoped refresh', async () => {
    vi.useFakeTimers()
    const entities = [{ kind: 'character', id: 'character-2' }]
    const stop = startSyncReceiver()
    try {
        await expect.poll(() => state.socketInstances).toHaveLength(1)
        state.socketInstances[0].receive({ type: 'database-invalidated', entities })
        await vi.runAllTimersAsync()

        expect(state.reconcileServerDatabase).toHaveBeenCalledOnce()
        expect(state.reconcileServerDatabase).toHaveBeenCalledWith(
            new Set(), false, new Set(), { entities, reconnect: false },
        )
    } finally {
        stop()
    }
})

it.each([
    ['legacy coarse invalidation', false],
    ['explicit full reset request', true],
] as const)('%s requests a full entity bootstrap', async (kind, allChats) => {
    vi.useFakeTimers()
    const stop = startSyncReceiver()
    try {
        await expect.poll(() => state.socketInstances).toHaveLength(1)
        if (allChats) {
            window.dispatchEvent(new CustomEvent('risu-sync-refresh-requested', { detail: { allChats: true } }))
        } else {
            state.socketInstances[0].receive({ type: 'database-invalidated' })
        }
        await vi.runAllTimersAsync()

        expect(state.reconcileServerDatabase).toHaveBeenCalledOnce()
        expect(state.reconcileServerDatabase).toHaveBeenCalledWith(
            new Set(), allChats, new Set(), { entities: undefined, reconnect: false },
        )
    } finally {
        stop()
    }
})
