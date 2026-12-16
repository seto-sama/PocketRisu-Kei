import { describe, expect, it } from 'vitest'
import type { Chat, Database } from '../storage/database.svelte'
import { collectGlobalBookmarks, remapBookmarkTags } from './bookmarkData'
import type { BookmarkCatalog } from './bookmarkTypes'

function chat(overrides: Partial<Chat> = {}): Chat {
    return {
        id: 'room-1',
        name: 'Room',
        message: [],
        note: '',
        localLore: [],
        ...overrides,
    }
}

describe('server bookmark catalog projection', () => {
    it('joins server rows with current character and chat names', () => {
        const db = {
            characters: [{ chaId: 'character-1', name: 'Character', chats: [chat()] }],
        } as unknown as Database
        const catalog: BookmarkCatalog = {
            revision: 1,
            entries: [
                {
                    characterId: 'character-1',
                    chatId: 'room-1',
                    messageId: 'message-1',
                    name: 'Saved',
                    preview: 'Body',
                    sortOrder: 0,
                    tagIds: [],
                },
            ],
        }

        expect(collectGlobalBookmarks(db, catalog)).toEqual([
            expect.objectContaining({
                name: 'Saved',
                characterName: 'Character',
                chatName: 'Room',
                characterIndex: 0,
                chatIndex: 0,
            }),
        ])
    })

    it('remaps imported tag collisions without changing message ids', () => {
        const value = chat({
            bookmarks: ['message-1'],
            bookmarkTagIds: { 'message-1': ['old-tag', 'stable-tag'] },
        })
        remapBookmarkTags(value, { 'old-tag': 'new-tag', 'stable-tag': 'stable-tag' })
        expect(value.bookmarks).toEqual(['message-1'])
        expect(value.bookmarkTagIds).toEqual({ 'message-1': ['new-tag', 'stable-tag'] })
    })
})
