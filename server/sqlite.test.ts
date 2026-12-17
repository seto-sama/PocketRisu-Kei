import { rmSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { openDatabase, withTransaction } from './sqlite.js'

describe('sqlite helpers', () => {
  const databases: DatabaseSync[] = []
  const directories: string[] = []

  afterEach(() => {
    for (const database of databases.splice(0)) database.close()
    for (const directory of directories.splice(0)) {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('rolls back a nested transaction to its savepoint only', () => {
    const db = openDatabase(':memory:')
    databases.push(db)
    db.exec('CREATE TABLE items (name TEXT)')
    const insert = db.prepare('INSERT INTO items VALUES (?)')
    withTransaction(db, () => {
      insert.run('outer')
      expect(() =>
        withTransaction(db, () => {
          insert.run('inner')
          throw new Error('inner failure')
        }),
      ).toThrow('inner failure')
    })
    expect(
      db
        .prepare('SELECT name FROM items')
        .all()
        .map(row => row.name),
    ).toEqual(['outer'])
    expect(db.isTransaction).toBe(false)
  })
})
