import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Chat, character } from './storage/database.svelte'

const mocks = vi.hoisted(() => ({
  DBState: { db: { characters: [] as character[], hypaV3PresetId: 0, hypaV3Presets: [] as unknown[] } },
  selIdState: { selId: 0 },
  save: vi.fn(async (_options?: unknown) => {}),
  hydrate: vi.fn(),
  create: vi.fn(),
  saveChat: vi.fn(),
}))
vi.mock('./globalApi.svelte', () => ({ createPersistedChat: mocks.create, changeChatTo: vi.fn() }))
vi.mock('./stores.svelte', () => ({
  DBState: mocks.DBState,
  selIdState: mocks.selIdState,
  selectCharacter: (index: number) => {
    mocks.selIdState.selId = index
  },
  invalidateChatMessageRender: vi.fn(),
}))
vi.mock('./storage/databaseSave.svelte', () => ({ requestImmediateSave: mocks.save }))
vi.mock('./storage/chatPromptState.svelte', () => ({ getChatDatabase: () => mocks.DBState.db }))
vi.mock('./storage/chatStorage', () => ({ ensureChatHydrated: mocks.hydrate, saveChatToServer: mocks.saveChat }))
vi.mock('./alert.svelte', () => ({ notifySuccess: vi.fn(), notifyError: vi.fn() }))
vi.mock('svelte-sonner', () => ({ toast: { dismiss: vi.fn() } }))

import { deleteChat, deleteMessages, deleteSwipeWithUndo, editMessageWithUndo } from './chatUndo'
import { canUndo, clearUndoHistory, undoLastAction } from './undo'
import { getChatPage, setChatPage } from './storage/chatSelection.svelte'

function room(id: string): Chat {
  return {
    id,
    name: id,
    note: 'notes',
    localLore: [],
    message: ['a', 'b', 'c', 'd'].map(chatId => ({ chatId, data: chatId, role: 'user' })),
  }
}
function owner(chats = [room('room-1'), room('room-2')]): character {
  return { chaId: 'character-1', chats, chatFolders: [] } as unknown as character
}

beforeEach(() => {
  clearUndoHistory()
  vi.clearAllMocks()
  mocks.DBState.db.characters = [owner()]
  mocks.selIdState.selId = 0
  mocks.hydrate.mockImplementation(async (character: character, index: number) => character.chats[index])
  mocks.create.mockImplementation(async (character: character, chat: Chat, index: number) => {
    character.chats.splice(index, 0, chat)
    return chat
  })
  setChatPage(mocks.DBState.db.characters[0], 0)
})

describe('deleted messages and chats', () => {
  it('restores single and tail deletions without losing later edits or duplicating messages on save retry', async () => {
    const character = mocks.DBState.db.characters[0]
    const chat = character.chats[0]
    deleteMessages(character, chat, 1)
    deleteMessages(character, chat, 1, 2)
    chat.message[0].data = 'edited later'
    chat.message.push({ chatId: 'new', data: 'new message', role: 'user' })
    mocks.save.mockRejectedValueOnce(new Error('offline'))
    expect(await undoLastAction()).toBe(false)
    expect(await undoLastAction()).toBe(true)
    expect(await undoLastAction()).toBe(true)
    expect(chat.message.map(message => message.chatId)).toEqual(['a', 'b', 'c', 'd', 'new'])
    expect(chat.message[0].data).toBe('edited later')
  })

  it('restores a reviewed deletion once, keeping later messages and consuming its undo entry', async () => {
    const character = mocks.DBState.db.characters[0]
    const chat = character.chats[0]
    const original = structuredClone(chat.message)
    const restore = deleteMessages(character, chat, 1)
    chat.message.unshift({ role: 'user', chatId: 'earlier', data: 'earlier' })
    expect(restore()).toBe(true)
    expect(chat.message.slice(1)).toEqual(original)
    expect(canUndo()).toBe(false)
    const again = deleteMessages(character, chat, 2)
    expect(await undoLastAction()).toBe(true)
    expect(again()).toBe(false)
    expect(chat.message.slice(1)).toEqual(original)
  })

  it.each([
    { preserveOnlyEarlierMemory: false, kept: ['orphan', 'old', 'last'] },
    { preserveOnlyEarlierMemory: true, kept: ['orphan', 'old'] },
  ])('keeps $kept after deleting the last messages and restores the rest on undo', async ({ kept, ...option }) => {
    mocks.DBState.db.hypaV3Presets = [{ settings: { preserveOrphanedMemory: true, ...option } }]
    const character = mocks.DBState.db.characters[0]
    const chat = character.chats[0]
    const summaries = Object.entries({ orphan: ['gone'], old: ['a', 'b'], last: ['c', 'd'] }).map(
      ([text, chatMemos]) => ({ text, chatMemos, isImportant: false }),
    )
    chat.hypaV3Data = { summaries: structuredClone(summaries) }
    deleteMessages(character, chat, 2, 2)
    expect(chat.hypaV3Data.summaries.map(summary => summary.text)).toEqual(kept)
    await undoLastAction()
    expect(chat.hypaV3Data.summaries).toEqual(summaries)
  })

  it('hydrates a deleted room and restores its identity, position and body after navigation', async () => {
    const character = mocks.DBState.db.characters[0]
    const original = room('room-2')
    character.chats[1] = { ...original, message: [], _placeholder: true }
    mocks.hydrate.mockImplementation(async (character: character, index: number) => {
      character.chats[index] = original
      return original
    })
    await deleteChat(character.chaId, original.id)
    expect(character.chats.map(chat => chat.id)).toEqual(['room-1'])
    mocks.DBState.db.characters.push({ ...owner(), chaId: 'another' })
    mocks.selIdState.selId = 1
    expect(await undoLastAction()).toBe(true)
    expect(character.chats[1]).toEqual(original)
    expect(mocks.selIdState.selId).toBe(0)
  })

  it('preserves a nondeleted active room and repairs selection when the active room is deleted', async () => {
    const character = mocks.DBState.db.characters[0]
    character.chats.push(room('room-3'))
    setChatPage(character, 1)
    await deleteChat(character.chaId, 'room-1')
    expect(character.chats[getChatPage(character)].id).toBe('room-2')
    await deleteChat(character.chaId, 'room-2')
    expect(character.chats[getChatPage(character)].id).toBe('room-3')
  })

  it('undoes saved edits, message deletion, and room deletion together in reverse order', async () => {
    const character = mocks.DBState.db.characters[0]
    editMessageWithUndo(character, character.chats[0], character.chats[0].message[1], 'edited')
    deleteMessages(character, character.chats[0], 1)
    await deleteChat(character.chaId, 'room-1')
    await undoLastAction()
    await undoLastAction()
    expect(character.chats[0].message.map(message => message.chatId)).toEqual(['a', 'b', 'c', 'd'])
    expect(character.chats[0].message[1].data).toBe('edited')
    await undoLastAction()
    expect(character.chats[0].message[1].data).toBe('b')
  })

  it('restores a saved edit and its active swipe while preserving unrelated message metadata', async () => {
    const character = mocks.DBState.db.characters[0]
    const chat = character.chats[0]
    const message = chat.message[0]
    message.swipes = ['a', 'alternate']
    message.swipeId = 0
    editMessageWithUndo(character, chat, message, 'edited')
    message.role = 'char'
    expect(await undoLastAction()).toBe(true)
    expect(message.data).toBe('a')
    expect(message.swipes).toEqual(['a', 'alternate'])
    expect(message.role).toBe('char')
  })

  it('rejects deleting the last room or an unhydrated body and waits for streaming to stop before undo', async () => {
    const character = mocks.DBState.db.characters[0]
    character.chats[1]._placeholder = true
    await expect(deleteChat(character.chaId, 'room-2')).rejects.toThrow()
    expect(character.chats).toHaveLength(2)
    character.chats.pop()
    await expect(deleteChat(character.chaId, 'room-1')).rejects.toThrow()
    const chat = character.chats[0]
    deleteMessages(character, chat, 1)
    chat.isStreaming = true
    expect(await undoLastAction()).toBe(false)
    expect(canUndo()).toBe(true)
    chat.isStreaming = false
    expect(await undoLastAction()).toBe(true)
  })

  it('restores a deleted swipe with its selection and metadata, retrying after a failed save', async () => {
    const character = mocks.DBState.db.characters[0]
    const chat = character.chats[0]
    const message = chat.message[3]
    Object.assign(message, {
      role: 'char',
      data: 'second',
      swipes: ['first', 'second'],
      swipeId: 1,
      swipeMetadata: [{ chatId: 'first-id' }, { chatId: 'd' }],
    })
    const snapshot = structuredClone(message)
    expect(deleteSwipeWithUndo(character, chat, message)).toBe(true)
    expect(chat.message[3]).toMatchObject({ chatId: 'first-id', data: 'first' })
    expect(chat.message[3].swipes).toBeUndefined()
    mocks.save.mockRejectedValueOnce(new Error('offline'))
    expect(await undoLastAction()).toBe(false)
    expect(await undoLastAction()).toBe(true)
    expect(chat.message[3]).toEqual(snapshot)
  })
})
