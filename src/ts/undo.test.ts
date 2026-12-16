import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('./alert.svelte', () => ({ notifySuccess: vi.fn(), notifyError: vi.fn() }))
vi.mock('svelte-sonner', () => ({ toast: { dismiss: vi.fn() } }))
import { canUndo, clearUndoHistory, recordPatchUndo, recordUndo, undoLastAction } from './undo'

beforeEach(() => {
    clearUndoHistory()
    vi.clearAllMocks()
})

describe('action undo history', () => {
    it('restores the latest 20 actions in reverse order', async () => {
        const restored: number[] = []
        for (let index = 0; index < 22; index++)
            recordUndo(() => {
                restored.push(index)
            }, 'changed')
        while (canUndo()) await undoLastAction()
        expect(restored).toEqual(Array.from({ length: 20 }, (_, index) => 21 - index))
        expect(await undoLastAction()).toBe(false)
    })

    it('serializes restoration and keeps failed operations available for retry', async () => {
        let finish!: () => void
        const restore = vi
            .fn()
            .mockRejectedValueOnce(new Error('offline'))
            .mockImplementationOnce(
                () =>
                    new Promise<void>(resolve => {
                        finish = resolve
                    }),
            )
        recordUndo(restore, 'changed')
        expect(await undoLastAction()).toBe(false)
        expect(canUndo()).toBe(true)
        const pending = undoLastAction()
        expect(await undoLastAction()).toBe(false)
        finish()
        expect(await pending).toBe(true)
        expect(canUndo()).toBe(false)
    })

    it('uses guarded patches to preserve unrelated edits and refuses conflicting newer values', async () => {
        let state = { content: 'new', name: 'original' }
        recordPatchUndo({
            before: { content: 'old', name: 'original' },
            after: state,
            read: async () => state,
            write: restored => {
                state = restored
            },
            message: 'edited',
        })
        state = { ...state, name: 'renamed' }
        expect(await undoLastAction()).toBe(true)
        expect(state).toEqual({ content: 'old', name: 'renamed' })
        recordPatchUndo({
            before: { ...state, content: 'earlier' },
            after: state,
            read: async () => state,
            write: restored => {
                state = restored
            },
            message: 'edited',
        })
        state.content = 'remote change'
        expect(await undoLastAction()).toBe(false)
        expect(state.content).toBe('remote change')
    })
})
