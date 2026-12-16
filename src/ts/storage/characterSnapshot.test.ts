import { afterEach, describe, expect, it, vi } from 'vitest'
import { getCharacterByIndex, getCurrentCharacter, getDatabase } from './database.svelte'
import { DBState, selectCharacter } from '../stores.svelte'

vi.mock('../globalApi.svelte', () => ({
    forageStorage: { realStorage: null },
    saveAsset: async () => '',
}))
vi.mock('./autoStorage', () => ({ forageStorage: { realStorage: null } }))
vi.mock('../alert.svelte', () => ({ notifySuccess: vi.fn(), alertError: vi.fn() }))
vi.mock('../../lang', () => ({ language: {}, changeLanguage: vi.fn() }))
vi.mock('../gui/breakpoints', () => ({ lgViewport: { current: false } }))

function snapshotFixture(data: {
    characters: { name: string; chats: object[] }[]
    pluginCustomStorage?: Record<string, unknown>
}) {
    return data as typeof DBState.db
}

const previousDatabase = DBState.db

afterEach(() => {
    DBState.db = previousDatabase
    selectCharacter(-1)
})

describe('character snapshots', () => {
    it('initializes the live database character list when it is missing', () => {
        DBState.db = {} as typeof DBState.db

        expect(getCharacterByIndex(0, { snapshot: true })).toBeUndefined()
        expect(DBState.db.characters).toEqual([])
    })

    it('snapshots the requested character without visiting unrelated database data', () => {
        let unrelatedReads = 0
        const unrelated = Object.defineProperty({}, 'expensive', {
            enumerable: true,
            get() {
                unrelatedReads += 1
                throw new Error('unrelated data should not be read')
            },
        })
        DBState.db = snapshotFixture({
            characters: [{ name: 'selected', chats: [{ message: [{ data: 'hello' }] }] }],
            pluginCustomStorage: { unrelated },
        })

        expect(getCharacterByIndex(0, { snapshot: true })).toMatchObject({ name: 'selected' })
        expect(unrelatedReads).toBe(0)
    })

    it('uses the selected index and returns a detached character snapshot', () => {
        DBState.db = snapshotFixture({
            characters: [
                { name: 'first', chats: [] },
                { name: 'second', chats: [{ message: [{ data: 'original' }] }] },
            ],
        })
        selectCharacter(1)

        const live = getCharacterByIndex(1)
        const snapshot = getCurrentCharacter({ snapshot: true })
        expect(live).toBe(DBState.db.characters[1])
        expect(snapshot).toMatchObject({ name: 'second' })

        snapshot.name = 'changed'
        snapshot.chats[0].message[0].data = 'changed'
        expect(DBState.db.characters[1].name).toBe('second')
        expect(DBState.db.characters[1].chats[0].message[0].data).toBe('original')
    })

    it('can snapshot a card without traversing chat bodies', () => {
        const chat = {
            get message() {
                throw new Error('unexpected message read')
            },
        }
        DBState.db = snapshotFixture({ characters: [{ name: 'card', chats: [chat] }] })
        expect(getCharacterByIndex(0, { snapshot: true, omitChats: true })).toMatchObject({ name: 'card', chats: [] })
    })

    it('keeps whole-database snapshots inclusive and detached', () => {
        DBState.db = snapshotFixture({
            characters: [{ name: 'character', chats: [] }],
            pluginCustomStorage: { unrelated: { value: 'database data' } },
        })

        const snapshot = getDatabase({ snapshot: true })
        expect(snapshot.pluginCustomStorage.unrelated).toEqual({ value: 'database data' })
        snapshot.characters[0].name = 'changed'
        Object.assign(snapshot.pluginCustomStorage.unrelated, { value: 'changed' })

        expect(DBState.db.characters[0].name).toBe('character')
        expect(DBState.db.pluginCustomStorage.unrelated).toEqual({ value: 'database data' })
    })
})
