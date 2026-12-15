import { describe, test, expect, vi, beforeEach } from 'vitest'
import { loadChatDraft, flushChatDraft, removeChatDraft, sweepOrphanDrafts, chatDraftKey } from './chatDraft'

const { mockStore, mockState } = vi.hoisted(() => ({
    mockStore: new Map<string, Uint8Array>(),
    mockState: {
        setItemGate: null as Promise<void> | null,
        onSetItem: null as (() => void) | null,
        setItemThrowsAfterStore: false,
    },
}))

vi.mock('./autoStorage', () => ({
    forageStorage: {
        async keys(prefix = '') {
            return [...mockStore.keys()].filter(k => k.startsWith(prefix))
        },
        async setItem(key: string, value: Uint8Array) {
            mockState.onSetItem?.()
            if (mockState.setItemGate) await mockState.setItemGate
            mockStore.set(key, value)
            if (mockState.setItemThrowsAfterStore) throw new Error('response lost')
        },
        async getItem(key: string) {
            return mockStore.get(key) ?? null
        },
        async removeItem(key: string) {
            mockStore.delete(key)
        },
    },
}))

beforeEach(() => {
    mockStore.clear()
    mockState.setItemGate = null
    mockState.onSetItem = null
    mockState.setItemThrowsAfterStore = false
})

// Distinct ids isolate the module-level index.

describe('chatDraft write ordering', () => {
    test('a delayed save cannot resurrect a draft a later remove deleted', async () => {
        let releaseSave!: () => void
        let markSaveStarted!: () => void
        mockState.setItemGate = new Promise(resolve => {
            releaseSave = resolve
        })
        const saveStarted = new Promise<void>(resolve => {
            markSaveStarted = resolve
        })
        mockState.onSetItem = markSaveStarted

        void flushChatDraft('ser', 'c1', { m: 'hello' })
        await saveStarted
        const remove = removeChatDraft('ser', 'c1')
        releaseSave()
        await remove
        const loaded = await loadChatDraft('ser', 'c1')
        expect(loaded).toBeNull()
        expect(mockStore.has(chatDraftKey('ser', 'c1'))).toBe(false)
    })

    test('a sent chat can still hold a new draft afterwards', async () => {
        void flushChatDraft('ser2', 'c1', { m: 'first' })
        void removeChatDraft('ser2', 'c1')
        void flushChatDraft('ser2', 'c1', { m: 'second' })
        const loaded = await loadChatDraft('ser2', 'c1')
        expect(loaded).toEqual({ m: 'second' })
    })

    test('send removes a draft whose save response was lost (server has it, index does not)', async () => {
        mockState.setItemThrowsAfterStore = true
        await flushChatDraft('lost', 'c1', { m: 'sent text' })
        mockState.setItemThrowsAfterStore = false
        expect(mockStore.has(chatDraftKey('lost', 'c1'))).toBe(true)
        await removeChatDraft('lost', 'c1')
        expect(mockStore.has(chatDraftKey('lost', 'c1'))).toBe(false)
    })
})

describe('sweepOrphanDrafts', () => {
    test('removes drafts whose chat is gone, keeps existing ones', async () => {
        void flushChatDraft('keep', 'c1', { m: 'still here' })
        void flushChatDraft('gone', 'c1', { m: 'orphan' })
        await loadChatDraft('keep', 'c1')
        await sweepOrphanDrafts(new Set([chatDraftKey('keep', 'c1')]))
        await loadChatDraft('keep', 'c1')
        expect(mockStore.has(chatDraftKey('keep', 'c1'))).toBe(true)
        expect(mockStore.has(chatDraftKey('gone', 'c1'))).toBe(false)
    })
})

describe('chatDraft round trip', () => {
    test('load returns a saved draft', async () => {
        void flushChatDraft('load', 'c1', { m: 'remember me' })
        const loaded = await loadChatDraft('load', 'c1')
        expect(loaded).toEqual({ m: 'remember me' })
    })
})
