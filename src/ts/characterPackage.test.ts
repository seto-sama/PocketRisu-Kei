// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest'
import { zip } from './process/zip'

const mocks = vi.hoisted(() => ({
    db: { characters: [] as any[] },
    alertError: vi.fn(),
}))

vi.mock('./alert.svelte', () => ({
    alertConfirm: vi.fn(async () => true),
    alertError: mocks.alertError,
    alertProgress: vi.fn(),
    alertWait: vi.fn(),
    notifySuccess: vi.fn(),
}))
vi.mock('./storage/database.svelte', () => ({
    getDatabase: () => mocks.db,
    setDatabase: vi.fn(),
    normalizeChat: (chat: unknown) => chat,
}))
vi.mock('./characterCards', () => ({
    importCharacterProcess: vi.fn(async () => ({ chaId: 'imported', name: 'Imported', chats: [] })),
}))
vi.mock('./globalApi.svelte', () => ({ checkCharOrder: vi.fn(), requestImmediateSave: vi.fn() }))

import { importCharacterPackage } from './characterPackage'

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
    mocks.db.characters = [{ chaId: 'existing', chats: [] }]
})

it('adds no character when a later package step fails', async () => {
    await importCharacterPackage(await packageWithBrokenChats())

    expect(mocks.alertError).toHaveBeenCalledOnce()
    expect(mocks.db.characters.map(char => char.chaId)).toEqual(['existing'])
})
