import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ db: {} as object, confirm: vi.fn() }))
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

import { editListsWithUndo } from './listUndo'
import { clearUndoHistory, undoLastAction } from './undo'

beforeEach(() => {
  clearUndoHistory()
  mocks.confirm.mockReset()
})

describe('editListsWithUndo', () => {
  it('restores into the owning character after the selection moved on', async () => {
    const db = {
      modules: [],
      characters: [
        { chaId: 'a', alternateGreetings: ['one', 'two'], chats: [] },
        { chaId: 'b', alternateGreetings: [], chats: [] },
      ],
    }
    mocks.db = db
    const greetings = db.characters[0].alternateGreetings
    await editListsWithUndo([greetings], () => greetings.splice(0, 1), 'removed', 'confirm?')
    db.characters.reverse()
    expect(await undoLastAction()).toBe(true)
    expect(db.characters[1].alternateGreetings).toEqual(['one', 'two'])
    expect(db.characters[0].alternateGreetings).toEqual([])
    expect(mocks.confirm).not.toHaveBeenCalled()
  })

  it('restores preset regex into its preset once another preset is active', async () => {
    const db = {
      modules: [],
      characters: [],
      activePromptPresetId: 'p1',
      presetRegex: [{ comment: 'keep' }, { comment: 'drop' }],
      botPresets: [
        { id: 'p1', regex: [] },
        { id: 'p2', regex: [] },
      ],
    }
    mocks.db = db
    await editListsWithUndo(
      [db.presetRegex],
      () => {
        db.presetRegex = db.presetRegex.slice(0, 1)
      },
      'removed',
      'confirm?',
    )
    db.botPresets[0].regex = db.presetRegex
    db.activePromptPresetId = 'p2'
    db.presetRegex = []
    expect(await undoLastAction()).toBe(true)
    expect(db.botPresets[0].regex).toEqual([{ comment: 'keep' }, { comment: 'drop' }])
    expect(db.presetRegex).toEqual([])
  })

  it('restores an entry even after another entry in the same list was edited', async () => {
    const db = {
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
    mocks.db = db
    const lore = db.characters[0].globalLore
    await editListsWithUndo([lore], () => lore.splice(0, 1), 'removed', 'confirm?')
    lore[0].key = 'edited'
    expect(await undoLastAction()).toBe(true)
    expect(db.characters[0].globalLore).toEqual([
      { id: 'x', key: 'x' },
      { id: 'y', key: 'edited' },
    ])
  })
})
