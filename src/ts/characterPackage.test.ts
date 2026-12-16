// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest'
import { zip } from './process/zip'

const mocks = vi.hoisted(() => ({
    db: { characters: [] as any[], personas: [{ id: 'p', name: 'Test persona' }] },
    confirm: vi.fn(async (_summary: string) => true),
    chunks: [] as Uint8Array[],
    storage: { exportChats: vi.fn(), fetchChatProjections: vi.fn(), fetchBookmarkCompatibility: vi.fn() },
    alertError: vi.fn(),
}))

vi.mock('./alert.svelte', () => ({
    alertConfirm: mocks.confirm,
    alertError: mocks.alertError,
    alertProgress: vi.fn(),
    alertWait: vi.fn(),
    notifySuccess: vi.fn(),
}))
vi.mock('./storage/database.svelte', () => ({
    getDatabase: () => mocks.db,
    getCharacterByIndex: (index: number, options?: { omitChats?: boolean }) => {
        const char = mocks.db.characters[index]
        return options?.omitChats ? { ...char, chats: [] } : char
    },
    setDatabase: vi.fn(),
    normalizeChat: (chat: unknown) => chat,
}))
vi.mock('./characterCards', () => ({
    importCharacterProcess: vi.fn(async () => ({ chaId: 'imported', name: 'Imported', chats: [] })),
}))
vi.mock('./globalApi.svelte', () => ({
    checkCharOrder: vi.fn(),
    requestImmediateSave: vi.fn(),
    LocalWriter: class {
        async init() {
            mocks.chunks = []
        }
        async write(bytes: Uint8Array) {
            mocks.chunks.push(bytes.slice())
        }
        async close() {}
    },
}))

vi.mock('./storage/autoStorage', () => ({ forageStorage: { Init: vi.fn(), realStorage: mocks.storage } }))

import { exportCharacterPackage, importCharacterPackage } from './characterPackage'

async function packageWithBrokenChats() {
    const writer = new zip.ZipWriter(new zip.Uint8ArrayWriter())
    const add = (name: string, text: string) => writer.add(name, new zip.TextReader(text))
    await add(
        'manifest.json',
        JSON.stringify({
            type: 'risuCharacterPackage',
            version: 1,
            character: { name: 'Imported', file: 'character/Imported.charx' },
            chats: { count: 1, file: 'chats.json' },
        }),
    )
    await add('character/Imported.charx', 'charx')
    await add('chats.json', '{ not json')
    return { name: 'package.zip', data: await writer.close() }
}

beforeEach(() => {
    vi.clearAllMocks()
    mocks.db.characters = [{ chaId: 'existing', chats: [] }]
})

it('adds no character when a later package step fails', async () => {
    await importCharacterPackage(await packageWithBrokenChats())

    expect(mocks.alertError).toHaveBeenCalledOnce()
    expect(mocks.db.characters.map(char => char.chaId)).toEqual(['existing'])
})

it.each([true, false])('previews a package without downloading chat bodies (includeChats=%s)', async includeChats => {
    mocks.db.characters = [{ chaId: 'c', name: 'Card', chats: [{ id: 'room', _placeholder: true }] }]
    mocks.storage.fetchChatProjections.mockImplementation(async field => (field === 'persona' ? [['p']] : [['image']]))
    mocks.confirm.mockResolvedValueOnce(false)
    await exportCharacterPackage(0, {
        includeCharacter: true,
        includeChats,
        includePersona: true,
        includeInlays: true,
    })
    expect(mocks.alertError).not.toHaveBeenCalled()
    expect(mocks.confirm).toHaveBeenCalledWith(expect.stringContaining('Test persona'))
    expect(mocks.storage.exportChats).not.toHaveBeenCalled()
})

it('packages unopened chat messages with bookmark compatibility and local folder metadata', async () => {
    const chat = { id: 'room', name: 'New', folderId: 'f', _placeholder: true, message: [] }
    mocks.db.characters = [{ chaId: 'c', name: 'Card', chats: [chat], chatFolders: [{ id: 'f' }] }]
    mocks.storage.fetchBookmarkCompatibility.mockResolvedValueOnce({
        entries: [{ chatId: 'room', data: { bookmarks: ['m'] } }],
    })
    const message = [{ chatId: 'm', role: 'user', data: 'synthetic' }]
    mocks.storage.exportChats.mockImplementationOnce(async function* () {
        yield { id: 'room', name: 'Old', message }
    })
    await exportCharacterPackage(0, {
        includeCharacter: false,
        includeChats: true,
        includePersona: false,
        includeInlays: false,
    })
    expect(mocks.alertError.mock.calls).toEqual([])
    const reader = new zip.ZipReader(new zip.Uint8ArrayReader(Buffer.concat(mocks.chunks)))
    try {
        const entry = (await reader.getEntries()).find(item => item.filename === 'chats/chats.json')
        if (!entry || !('getData' in entry)) throw new Error('Missing chats')
        expect(JSON.parse(await entry.getData(new zip.TextWriter()))).toMatchObject({
            type: 'risuAllChats',
            ver: 2,
            folders: [{ id: 'f' }],
            data: [{ id: 'room', name: 'New', folderId: 'f', message, bookmarks: ['m'] }],
        })
    } finally {
        await reader.close()
    }
})
