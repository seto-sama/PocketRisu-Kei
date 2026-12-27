import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { character } from './storage/database.svelte'

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  mergeTags: vi.fn(),
  finalizeBookmarks: vi.fn(),
}))

vi.mock('./storage/databaseSave.svelte', () => ({ requestImmediateSave: mocks.save }))
vi.mock('./bookmarks/bookmarkService.svelte', () => ({
  mergeBookmarkTagsForImport: mocks.mergeTags,
  finalizeImportedBookmarks: mocks.finalizeBookmarks,
}))

import { importRisuChats } from './chatImport'

function makeCharacter() {
  return { chaId: 'character-1', chats: [], chatFolders: [] } as character
}

describe('JSON chat import', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.save.mockResolvedValue(undefined)
    mocks.mergeTags.mockReturnValue({ 'old-tag': 'new-tag' })
    mocks.finalizeBookmarks.mockResolvedValue(undefined)
  })

  it('gives repeated imports fresh IDs and explicitly saves every chat body', async () => {
    const target = makeCharacter()
    const payload = () => ({
      type: 'risuAllChats',
      ver: 2,
      data: [
        { id: 'exported-id', name: 'Saved chat', message: [{ chatId: 'exported-message', data: 'body' }] },
        { name: 'Unopened chat', message: [{ data: 'legacy' }] },
      ],
    })
    await importRisuChats(payload(), target)
    const firstImportIds = target.chats.map(chat => chat.id)
    await importRisuChats(payload(), target)
    const ids = target.chats.map(chat => chat.id)
    expect(new Set(ids).size).toBe(4)
    expect(ids).not.toContain('exported-id')
    const messageIds = target.chats.flatMap(chat => chat.message.map(message => message.chatId))
    expect(messageIds.every(Boolean)).toBe(true)
    expect(new Set(messageIds).size).toBe(4)
    expect(messageIds).not.toContain('exported-message')
    expect(target.chats[0].message[0].data).toBe('body')
    const savedChatTargets = mocks.save.mock.calls.map(([options]) => options.chatTargets)
    expect(savedChatTargets).toEqual([
      firstImportIds.map(chatId => ({ characterId: 'character-1', chatId })),
      target.chats.slice(0, 2).map(chat => ({ characterId: 'character-1', chatId: chat.id })),
    ])
  })

  it('rejects ambiguous message IDs before installing folders, tags or chats', async () => {
    const target = makeCharacter()
    const data = {
      type: 'risuChat',
      ver: 2,
      folders: [{ id: 'folder' }],
      data: { message: [{ chatId: 'duplicate' }, { chatId: 'duplicate' }] },
    }
    await expect(importRisuChats(data, target)).rejects.toThrow('Duplicate entity ID')
    expect(target).toEqual(makeCharacter())
    expect(mocks.mergeTags).not.toHaveBeenCalled()
    expect(mocks.save).not.toHaveBeenCalled()
  })

  it('remaps imported folders and bookmark tags', async () => {
    const target = makeCharacter()
    target.chatFolders.push({ id: 'folder-1', folded: false })
    await importRisuChats(
      {
        type: 'risuChat',
        ver: 2,
        folders: [{ id: 'folder-1', name: 'Imported', folded: true }],
        bookmarkTags: [{ id: 'old-tag', name: 'Important' }],
        data: {
          name: 'V2 chat',
          message: [{ chatId: 'message-1', data: 'bookmarked' }],
          folderId: 'folder-1',
          bookmarks: ['message-1'],
          bookmarkTagIds: { 'message-1': ['old-tag'] },
        },
      },
      target,
    )
    const chat = target.chats[0]
    const messageId = chat.message[0].chatId
    expect(target.chatFolders[1].id).not.toBe('folder-1')
    expect(messageId).not.toBe('message-1')
    expect(target.chats[0]).toMatchObject({
      folderId: target.chatFolders[1].id,
      bookmarks: [messageId],
      bookmarkTagIds: { [messageId]: ['new-tag'] },
    })
    expect(mocks.mergeTags).toHaveBeenCalledWith([{ id: 'old-tag', name: 'Important' }])
    expect(mocks.finalizeBookmarks).toHaveBeenCalledWith(target.chats)
  })
})
