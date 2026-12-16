import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ db: {} as any, confirm: vi.fn() }))
vi.mock('./stores.svelte', () => ({
    DBState: {
        get db() {
            return mocks.db
        },
    },
}))
vi.mock('./globalApi.svelte', () => ({ requestImmediateSave: vi.fn() }))
vi.mock('./alert.svelte', () => ({ alertConfirm: mocks.confirm, notifySuccess: vi.fn(), notifyError: vi.fn() }))
vi.mock('./storage/chatStorage', () => ({ ensureChatHydrated: vi.fn() }))
vi.mock('svelte-sonner', () => ({ toast: { dismiss: vi.fn() } }))

import { removeWithUndo } from './listUndo'
import { clearUndoHistory, undoLastAction } from './undo'

beforeEach(() => {
    clearUndoHistory()
    mocks.confirm.mockReset()
})

describe('removeWithUndo', () => {
    it('restores into the owning character after the selection moved on', async () => {
        mocks.db = {
            modules: [],
            characters: [
                { chaId: 'a', alternateGreetings: ['one', 'two'], chats: [] },
                { chaId: 'b', alternateGreetings: [], chats: [] },
            ],
        }
        const greetings = mocks.db.characters[0].alternateGreetings
        await removeWithUndo([greetings], () => greetings.splice(0, 1), 'removed', 'confirm?')
        mocks.db.characters.reverse()

        expect(await undoLastAction()).toBe(true)
        expect(mocks.db.characters[1].alternateGreetings).toEqual(['one', 'two'])
        expect(mocks.db.characters[0].alternateGreetings).toEqual([])
        expect(mocks.confirm).not.toHaveBeenCalled()
    })

    it('restores preset regex into its preset once another preset is active', async () => {
        mocks.db = {
            modules: [],
            characters: [],
            activePromptPresetId: 'p1',
            presetRegex: [{ comment: 'keep' }, { comment: 'drop' }],
            botPresets: [
                { id: 'p1', regex: [] },
                { id: 'p2', regex: [] },
            ],
        }
        await removeWithUndo(
            [mocks.db.presetRegex],
            () => {
                mocks.db.presetRegex = mocks.db.presetRegex.slice(0, 1)
            },
            'removed',
            'confirm?',
        )
        mocks.db.botPresets[0].regex = mocks.db.presetRegex
        mocks.db.activePromptPresetId = 'p2'
        mocks.db.presetRegex = []

        expect(await undoLastAction()).toBe(true)
        expect(mocks.db.botPresets[0].regex).toEqual([{ comment: 'keep' }, { comment: 'drop' }])
        expect(mocks.db.presetRegex).toEqual([])
    })

    it('restores an entry even after another entry in the same list was edited', async () => {
        mocks.db = {
            modules: [],
            characters: [
                {
                    chaId: 'a',
                    globalLore: [
                        { id: 'x', key: 'x' },
                        { id: 'y', key: 'y' },
                    ],
                    chats: [],
                },
            ],
        }
        const lore = mocks.db.characters[0].globalLore
        await removeWithUndo([lore], () => lore.splice(0, 1), 'removed', 'confirm?')
        lore[0].key = 'edited'

        expect(await undoLastAction()).toBe(true)
        expect(mocks.db.characters[0].globalLore).toEqual([
            { id: 'x', key: 'x' },
            { id: 'y', key: 'edited' },
        ])
    })

    it('asks first when the list is not stored yet', async () => {
        mocks.db = { modules: [], characters: [] }
        const draft = ['x']
        mocks.confirm.mockResolvedValue(false)

        expect(await removeWithUndo([draft], () => draft.pop(), 'removed', 'confirm?')).toBe(false)
        expect(draft).toEqual(['x'])
        expect(await undoLastAction()).toBe(false)
    })
})
