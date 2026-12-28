// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createBlankChar } from '../blankCharacter'
import type { BookmarkCatalogEntry } from '../bookmarks/bookmarkTypes'
import { DBState, selectCharacter } from '../stores.svelte'
import { getCurrentChat } from '../storage/database.svelte'
import * as databaseSave from '../storage/databaseSave.svelte'
import * as storage from '../storage/chatStorage'
import { createProposal } from './creation'

vi.mock('../storage/client', () => ({
  forageStorage: {
    fetchBookmarkCompatibility: async () => ({ entries: [] }),
    fetchBookmarkCatalog: async () => ({ revision: 0, entries: [] }),
  },
}))

const text = (value: unknown) => String(value ?? '')

beforeEach(() => {
  const card = createBlankChar()
  DBState.db = { characters: [card], characterOrder: [card.chaId] } as typeof DBState.db
  selectCharacter(0)
})

afterEach(() => vi.restoreAllMocks())

it('carries recent messages and their summaries into an independent room and protects later edits on undo', async () => {
  vi.spyOn(storage, 'saveChatToServer').mockResolvedValue(undefined)
  const { db } = DBState
  const [card] = db.characters
  const chat = getCurrentChat()
  chat.message = [
    { chatId: 'one', role: 'user', data: 'First' },
    { chatId: 'two', role: 'char', data: 'Second' },
  ]
  chat.hypaV3Data = {
    summaries: [
      { chatMemos: ['one'], text: 'Earlier', isImportant: false },
      { chatMemos: ['two'], text: 'Later', isImportant: false },
    ],
  }
  chat.scriptstate = { count: 3 }
  const bookmarks: BookmarkCatalogEntry[] = []
  const proposal = createProposal(
    'chat',
    { name: 'Next', copyState: true, keepMessages: 1, summaryIndexes: [0], summary: 'Recap' },
    text,
    { context: () => ({ db, card, chat, bookmarks }), dirty: vi.fn() },
  )
  chat.note = 'manual'
  expect(await proposal.apply()).toBeNull()
  expect(card.chats).toHaveLength(1)
  chat.note = ''
  const undo = await proposal.apply()
  const room = getCurrentChat()
  const retained = room.message[0].chatId
  expect(retained).not.toBe('two')
  expect(room).toMatchObject({
    name: 'Next',
    scriptstate: { count: 3 },
    message: [{ data: 'Second' }],
    localLore: [{ alwaysActive: true, content: 'Earlier\n\nRecap' }],
    hypaV3Data: { summaries: [{ text: 'Later', chatMemos: [retained] }] },
  })
  room.scriptstate.count = 4
  expect(await undo()).toBe(false)
  expect(chat.scriptstate.count).toBe(3)
  room.scriptstate.count = 3
  bookmarks.push({
    characterId: card.chaId,
    chatId: room.id,
    messageId: retained,
    name: 'New',
    preview: '',
    tagIds: [],
    messageIndex: 0,
    sortOrder: 0,
  })
  expect(await undo()).toBe(false)
  bookmarks.pop()
  expect(await undo()).toBe(true)
  expect(card.chats).toEqual([chat])
  expect(chat.localLore).toEqual([])
  expect(chat.message).toHaveLength(2)
})

it('creates a character without elevated privileges and only trashes it if unchanged', async () => {
  const { db } = DBState
  const [card] = db.characters
  const proposal = createProposal(
    'character',
    {
      name: 'Sample',
      firstMessage: 'Start',
      lowLevelAccess: true,
      lorebook: [{ content: 'Notes' }],
      regex: [{ type: 'editoutput', in: 'x', out: 'y' }],
      lua: 'return 1',
    },
    text,
    { context: () => ({ db, card }), dirty: vi.fn() },
  )
  expect(db.characters).toHaveLength(1)
  const save = vi.spyOn(databaseSave, 'requestImmediateSave').mockResolvedValue(undefined)
  const undo = await proposal.apply()
  const created = db.characters[1]
  expect(db.characterOrder).toContain(created.chaId)
  expect(created).toMatchObject({
    firstMessage: 'Start',
    lowLevelAccess: false,
    chats: [{ message: [] }],
    globalLore: [{ content: 'Notes' }],
    customscript: [{ in: 'x' }],
    triggerscript: [{ effect: [{ code: 'return 1' }] }],
  })
  created.name = 'manual'
  expect(await undo()).toBe(false)
  created.name = 'Sample'
  expect(await undo()).toBe(true)
  expect(save).toHaveBeenCalledWith({ characterIds: [created.chaId] })
  expect(created.trashTime).toBeTruthy()
  expect(db.characterOrder).toEqual([card.chaId])
})
