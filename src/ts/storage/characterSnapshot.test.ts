import { afterEach, describe, expect, it, vi } from 'vitest'
import { getCharacterByIndex } from './database.svelte'
import { DBState, selectCharacter } from '../stores.svelte'

vi.mock('../globalApi.svelte', () => ({ forageStorage: {}, saveAsset: async () => '' }))
vi.mock('./client', () => ({ forageStorage: {} }))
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

  it('can snapshot a card without traversing chat bodies', () => {
    const chat = {
      get message() {
        throw new Error('unexpected message read')
      },
    }
    DBState.db = snapshotFixture({ characters: [{ name: 'card', chats: [chat] }] })
    expect(getCharacterByIndex(0, { snapshot: true, omitChats: true })).toMatchObject({ name: 'card', chats: [] })
  })
})
