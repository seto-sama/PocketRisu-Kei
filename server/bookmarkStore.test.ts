// @vitest-environment node
import { openDatabase } from './sqlite.js'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { createBookmarkStore } from './bookmarkStore.js'

const databases: DatabaseSync[] = []

function createStore() {
  const database = openDatabase(':memory:')
  databases.push(database)
  return createBookmarkStore(database)
}

function compatibleDatabase() {
  return {
    bookmarkTags: [{ id: 'tag-1', name: 'Favorites' }],
    characters: [
      {
        chaId: 'character-1',
        chats: [
          {
            id: 'chat-1',
            message: [{ chatId: 'message-1', data: '  bookmarked   body  ' }],
            bookmarks: ['message-1'],
            bookmarkNames: { 'message-1': 'Saved' },
            bookmarkTagIds: { 'message-1': ['tag-1'] },
          },
        ],
      },
    ],
  }
}

afterEach(() => {
  while (databases.length > 0) databases.pop()?.close()
})

describe('SQLite bookmark store', () => {
  it('migrates legacy chat fields once and removes the duplicate source', () => {
    const store = createStore()
    const database = compatibleDatabase()
    expect(store.migrateLegacyRecords([database])).toEqual({ changed: true, migrated: true })
    expect(database.bookmarkTags).toEqual([{ id: 'tag-1', name: 'Favorites' }])
    expect(database.characters[0].chats[0]).not.toHaveProperty('bookmarks')
    expect(store.catalog()).toEqual(
      expect.objectContaining({
        entries: [
          expect.objectContaining({
            characterId: 'character-1',
            chatId: 'chat-1',
            messageId: 'message-1',
            name: 'Saved',
            preview: 'bookmarked body',
            tagIds: [],
          }),
        ],
      }),
    )
    store.removeBookmarkEntry({
      characterId: 'character-1',
      chatId: 'chat-1',
      messageId: 'message-1',
    })
    const staleCompatibleCopy = compatibleDatabase()
    expect(store.migrateLegacyRecords([staleCompatibleCopy]).migrated).toBe(false)
    expect(store.catalog().entries).toEqual([])
  })

  it('retains omitted bookmark fields and clears explicitly empty ones', () => {
    const store = createStore()
    const target = { characterId: 'character', chatId: 'chat', messageId: 'message' }
    store.upsertBookmarkEntry({ ...target, name: ' Name ', preview: '  one   two ', tagIds: [' tag ', 'tag'] })
    store.patchBookmarkEntry(target, { name: '' })
    expect(store.catalog().entries[0]).toMatchObject({ name: 'one two', tagIds: ['tag'] })
    store.patchBookmarkEntry(target, { tagIds: [] })
    expect(store.compatibilityForTargets([target]).entries[0].data).toEqual({ bookmarks: ['message'] })
  })

  it('replaces canonical rows when a full compatible backup is imported', () => {
    const store = createStore()
    store.migrateLegacyRecords([{ characters: [] }])
    const imported = compatibleDatabase()
    imported.characters[0].chats[0].bookmarkTagIds['message-1'] = [' tag-1 ', '', 'tag-1']
    expect(store.replaceDatabaseCompatibility(imported).importedChats).toBe(1)
    expect(store.projectDatabaseCompatibility(imported)).toEqual(compatibleDatabase())
    expect(store.compatibilityForTargets([{ characterId: 'character-1', chatId: 'chat-1' }])).toEqual({
      entries: [
        {
          characterId: 'character-1',
          chatId: 'chat-1',
          data: {
            bookmarks: ['message-1'],
            bookmarkNames: { 'message-1': 'Saved' },
            bookmarkTagIds: { 'message-1': ['tag-1'] },
          },
        },
      ],
    })
  })
})
