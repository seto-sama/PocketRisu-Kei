import { describe, expect, it } from 'vitest'
import { assertDatabaseIds, ensureDatabaseIds, ensureUniqueEntityIds } from './id'

const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

describe('entity ids', () => {
  it('assigns UUID v4 IDs to missing identities while preserving existing IDs', () => {
    const items: { id?: string }[] = [{ id: 'existing-id' }, {}, { id: '' }]
    ensureUniqueEntityIds(items)
    expect(items[0].id).toBe('existing-id')
    expect(new Set(items.map(item => item.id)).size).toBe(items.length)
    for (const item of items.slice(1)) {
      expect(item.id).toMatch(uuidV4)
    }
  })

  it('rejects duplicate IDs without assigning missing IDs or renaming existing entities', () => {
    const items: { id?: string }[] = [{}, { id: 'duplicate' }, { id: 'duplicate' }]
    const before = structuredClone(items)
    expect(() => ensureUniqueEntityIds(items)).toThrow('Duplicate entity ID: duplicate')
    expect(items).toEqual(before)
  })

  it('fills identities at initialization and validates them without changing them afterward', () => {
    const database = { characters: [{ chats: [{}] }] }
    const before = structuredClone(database)
    expect(() => assertDatabaseIds(database)).toThrow()
    expect(database).toEqual(before)
    ensureDatabaseIds(database)
    const initialized = structuredClone(database)
    assertDatabaseIds(database)
    expect(database).toEqual(initialized)
  })
})
