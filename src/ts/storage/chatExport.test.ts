import { expect, it, vi } from 'vitest'
import type { character } from './database.svelte'

const storage = vi.hoisted(() => ({ exportChats: vi.fn(), fetchBookmarkCompatibility: vi.fn() }))
vi.mock('./client', () => ({ forageStorage: storage }))
vi.mock('./database.svelte', () => ({ getDatabase: () => ({}) }))
vi.mock('../globalApi.svelte', () => ({}))
import { allChatsBlob } from './chatExport'

it('exports unopened chat messages with bookmark compatibility and local folder metadata', async () => {
  const message = [{ chatId: 'm', role: 'user', data: 'synthetic' }]
  storage.fetchBookmarkCompatibility.mockResolvedValue({ entries: [{ chatId: 'room', data: { bookmarks: ['m'] } }] })
  storage.exportChats.mockImplementation(async function* () {
    yield { id: 'room', name: 'Old', message }
  })
  const chat = { id: 'room', name: 'New', folderId: 'f', _placeholder: true, message: [] }
  const onProgress = vi.fn()
  const blob = await allChatsBlob({ chaId: 'c', chats: [chat], chatFolders: [{ id: 'f' }] } as character, onProgress)
  expect(onProgress).toHaveBeenCalledWith(1)
  expect(JSON.parse(await blob.text())).toMatchObject({
    type: 'risuAllChats',
    ver: 2,
    folders: [{ id: 'f' }],
    data: [{ id: 'room', name: 'New', folderId: 'f', message, bookmarks: ['m'] }],
  })
})
