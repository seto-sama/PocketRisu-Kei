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
        characters: [{
            chaId: 'character-1',
            chats: [{
                id: 'chat-1',
                message: [{ chatId: 'message-1', data: '  bookmarked   body  ' }],
                bookmarks: ['message-1'],
                bookmarkNames: { 'message-1': 'Saved' },
                bookmarkTagIds: { 'message-1': ['tag-1'] },
            }],
        }],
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
        expect(store.catalog()).toEqual(expect.objectContaining({
            entries: [expect.objectContaining({
                characterId: 'character-1',
                chatId: 'chat-1',
                messageId: 'message-1',
                name: 'Saved',
                preview: 'bookmarked body',
                tagIds: [],
            })],
        }))
        store.removeBookmarkEntry({
            characterId: 'character-1', chatId: 'chat-1', messageId: 'message-1',
        })
        const staleCompatibleCopy = compatibleDatabase()
        expect(store.migrateLegacyRecords([staleCompatibleCopy]).migrated).toBe(false)
        expect(store.catalog().entries).toEqual([])
    })

    it('replaces canonical rows when a full compatible backup is imported', () => {
        const store = createStore()
        store.migrateLegacyRecords([{ characters: [] }])

        const imported = compatibleDatabase()
        expect(store.replaceDatabaseCompatibility(imported).importedChats).toBe(1)
        expect(store.compatibilityForTargets([
            { characterId: 'character-1', chatId: 'chat-1' },
        ])).toEqual({
            entries: [{
                characterId: 'character-1',
                chatId: 'chat-1',
                data: {
                    bookmarks: ['message-1'],
                    bookmarkNames: { 'message-1': 'Saved' },
                    bookmarkTagIds: { 'message-1': ['tag-1'] },
                },
            }],
        })
    })

    it('projects compatible fields for file export', () => {
        const store = createStore()
        store.replaceDatabaseCompatibility(compatibleDatabase())
        const exported = {
            characters: [{
                chaId: 'character-1',
                chats: [{ id: 'chat-1', message: [{ chatId: 'message-1', data: 'Body' }] }],
            }],
        }

        store.projectDatabaseCompatibility(exported)
        expect(exported.characters[0].chats[0]).toEqual(expect.objectContaining({
            bookmarks: ['message-1'],
            bookmarkNames: { 'message-1': 'Saved' },
        }))
    })

    it('moves the retired tag table out once', () => {
        const database = openDatabase(':memory:')
        databases.push(database)
        database.exec(`CREATE TABLE bookmark_tags (id TEXT PRIMARY KEY, name TEXT NOT NULL, sort_order INTEGER NOT NULL);
            INSERT INTO bookmark_tags VALUES ('tag-2', 'Second', 1), ('tag-1', 'First', 0);`)
        const store = createBookmarkStore(database)

        expect(store.takeLegacyTags()).toEqual([{ id: 'tag-1', name: 'First' }, { id: 'tag-2', name: 'Second' }])
        expect(store.takeLegacyTags()).toEqual([])
    })
})
