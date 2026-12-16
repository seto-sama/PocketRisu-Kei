import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
    fetchBookmarkCatalog: vi.fn(),
    putBookmark: vi.fn(),
    patchBookmark: vi.fn(),
    deleteBookmark: vi.fn(),
    fetchBookmarkCompatibility: vi.fn(),
}))
const dbState = vi.hoisted(() => ({ db: { bookmarkTags: [] as { id: string; name: string }[] } }))

vi.mock('../storage/autoStorage', () => ({ forageStorage: { realStorage: mocks } }))
vi.mock('../stores.svelte', () => ({ DBState: dbState }))

const catalog = {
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

describe('server bookmark client', () => {
    let service: typeof import('./bookmarkService.svelte')

    beforeEach(async () => {
        vi.clearAllMocks()
        vi.resetModules()
        dbState.db.bookmarkTags = [
            { id: 'tag-1', name: 'Tag' },
            { id: 'tag-2', name: 'Unused' },
        ]
        service = await import('./bookmarkService.svelte')
    })

    it('deduplicates an in-flight catalog request', async () => {
        let resolve!: (value: typeof catalog) => void
        mocks.fetchBookmarkCatalog.mockReturnValue(
            new Promise(r => {
                resolve = r
            }),
        )

        const first = service.ensureBookmarkCatalog()
        const second = service.ensureBookmarkCatalog()
        resolve(catalog)

        await expect(first).resolves.toEqual(catalog)
        await expect(second).resolves.toEqual(catalog)
        expect(mocks.fetchBookmarkCatalog).toHaveBeenCalledOnce()
    })

    it('installs the catalog returned by a bookmark mutation', async () => {
        mocks.putBookmark.mockResolvedValue(catalog)
        await service.createBookmark(
            {
                characterId: 'character-1',
                chatId: 'room-1',
                messageId: 'message-1',
            },
            'Saved',
        )

        expect(mocks.putBookmark).toHaveBeenCalledWith({
            characterId: 'character-1',
            chatId: 'room-1',
            messageId: 'message-1',
            name: 'Saved',
        })
        expect(service.bookmarkState.keys).toContain(service.bookmarkKey(catalog.entries[0]))
    })

    it('does not let a stale response overwrite a newer mutation revision', async () => {
        mocks.putBookmark.mockResolvedValue({ ...catalog, revision: 5 })
        await service.createBookmark(catalog.entries[0], 'Saved')
        mocks.fetchBookmarkCatalog.mockResolvedValue({ ...catalog, revision: 4, entries: [] })

        await service.refreshBookmarkCatalog()
        expect(service.bookmarkState.catalog.revision).toBe(5)
        expect(service.bookmarkState.catalog.entries).toHaveLength(1)
    })

    it('uses one compatibility response to prepare chat export clones', async () => {
        mocks.fetchBookmarkCompatibility.mockResolvedValue({
            entries: [
                {
                    characterId: 'character-1',
                    chatId: 'room-1',
                    data: {
                        bookmarks: ['message-1'],
                        bookmarkNames: { 'message-1': 'Saved' },
                        bookmarkTagIds: { 'message-1': ['tag-1'] },
                    },
                },
            ],
        })
        const source = {
            id: 'room-1',
            name: 'Room',
            note: '',
            localLore: [],
            message: [{ chatId: 'message-1', role: 'char', data: 'Body' }],
        } as any

        const result = await service.prepareBookmarkCompatibleChats('character-1', [source])

        expect(mocks.fetchBookmarkCompatibility).toHaveBeenCalledWith([
            { characterId: 'character-1', chatId: 'room-1' },
        ])
        expect(result.chats[0].bookmarks).toEqual(['message-1'])
        expect(result.chats[0].bookmarkNames).toEqual({ 'message-1': 'Saved' })
        expect(result.chats[0].bookmarkTagIds).toEqual({ 'message-1': ['tag-1'] })
        expect(result.tags).toEqual([{ id: 'tag-1', name: 'Tag' }])
        expect(source.bookmarks).toBeUndefined()
        mocks.fetchBookmarkCatalog.mockResolvedValue(catalog)
        await service.finalizeImportedBookmarks(result.chats)
        for (const key of ['bookmarks', 'bookmarkNames', 'bookmarkTagIds']) {
            expect(result.chats[0]).not.toHaveProperty(key)
        }
    })

    it('merges imported tags by id and re-issues ids whose name differs', () => {
        const idMap = service.mergeBookmarkTagsForImport([
            { id: 'tag-1', name: 'Tag' },
            { id: 'tag-2', name: 'Renamed' },
            { id: 'tag-3', name: 'New' },
        ])

        expect(idMap['tag-1']).toBe('tag-1')
        expect(idMap['tag-2']).not.toBe('tag-2')
        expect(idMap['tag-3']).toBe('tag-3')
        expect(dbState.db.bookmarkTags).toEqual([
            { id: 'tag-1', name: 'Tag' },
            { id: 'tag-2', name: 'Unused' },
            { id: idMap['tag-2'], name: 'Renamed' },
            { id: 'tag-3', name: 'New' },
        ])
    })
})
