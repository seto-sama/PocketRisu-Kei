// @vitest-environment node
import { openDatabase } from './sqlite.js'
import { describe, expect, it, onTestFinished } from 'vitest'
import { createClipboardStore } from './clipboardStore.js'

function createStore() {
  const database = openDatabase(':memory:')
  onTestFinished(() => database.close())
  return createClipboardStore(database)
}

describe('Kei clipboard store', () => {
  it('lists newest first and moves a re-copied text to the top', () => {
    const store = createStore()
    store.add('first')
    store.add('second')
    store.add('first')
    const { entries } = store.list()
    expect(entries).toMatchObject([{ text: 'first', createdAt: expect.any(Number), pinned: false }, { text: 'second' }])
    store.setPinned(entries[0].id, true)
    store.clearUnpinned()
    expect(store.list().entries).toEqual([{ ...entries[0], pinned: true }])
  })

  it('hides text copied outside the privacy guard while it is on', () => {
    const store = createStore()
    store.add('hidden chat quote')
    const [hidden] = store.list().entries
    store.add('guarded copy', { guarded: true })
    expect(store.list({ guarded: true }).entries).toMatchObject([{ text: 'guarded copy' }])
    expect(store.setPinned(hidden.id, true, { guarded: true })).toBe(false)
    expect(store.remove(hidden.id, { guarded: true })).toBe(false)
    store.clearUnpinned({ guarded: true })
    expect(store.list().entries).toEqual([hidden])
  })
})
