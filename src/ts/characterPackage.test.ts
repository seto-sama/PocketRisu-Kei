// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest'
import { zip } from './process/zip'

const mocks = vi.hoisted(() => ({
    db: { characters: [] as any[], personas: [{ id: 'p', name: 'Test persona' }] },
    confirm: vi.fn(async (_summary: string) => true),
    storage: { fetchChatState: vi.fn(), fetchChatProjections: vi.fn() },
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
vi.mock('./globalApi.svelte', () => ({ checkCharOrder: vi.fn(), requestImmediateSave: vi.fn() }))

vi.mock('./storage/autoStorage', () => ({ forageStorage: { realStorage: mocks.storage } }))

import { exportCharacterPackage, importCharacterPackage } from './characterPackage'

async function packageWithBrokenChats() {
    const writer = new zip.ZipWriter(new zip.Uint8ArrayWriter())
    const add = (name: string, text: string) => writer.add(name, new zip.TextReader(text))
    await add('manifest.json', JSON.stringify({
        type: 'risuCharacterPackage',
        version: 1,
        character: { name: 'Imported', file: 'character/Imported.charx' },
        chats: { count: 1, file: 'chats.json' },
    }))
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

it('previews a package with persona and inlay references without downloading chat bodies', async () => {
    mocks.db.characters = [{ chaId: 'c', name: 'Card', chats: [{ id: 'room', _placeholder: true }] }]
    mocks.storage.fetchChatProjections.mockImplementation(async field => field === 'persona' ? [['p']] : [['image']])
    mocks.confirm.mockResolvedValueOnce(false)
    await exportCharacterPackage(0, {
        includeCharacter: true, includeChats: false, includePersona: true, includeInlays: true,
    })
    expect(mocks.alertError).not.toHaveBeenCalled()
    expect(mocks.confirm).toHaveBeenCalledWith(expect.stringContaining('Test persona'))
    expect(mocks.storage.fetchChatState).not.toHaveBeenCalled()
})
