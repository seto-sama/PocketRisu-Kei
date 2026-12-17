// @vitest-environment node
import { randomBytes } from 'node:crypto'
import { expect, it } from 'vitest'
import { openDatabase } from './sqlite.js'
import { createAppDataStore } from './appDataStore.js'
import { createChunkStore } from './chunkStore.js'
import { measureDatabasePages } from './storageUsage.js'

it('assigns every database page to a category, splitting kv pages by key prefix', () => {
  using db = openDatabase(':memory:')
  db.exec('CREATE TABLE kv (key TEXT PRIMARY KEY, value BLOB NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0)')
  createChunkStore(db, { threshold: 1024 }).putValue('database/dbbackup-1.bin', randomBytes(300_000))
  createAppDataStore(db).replaceFromProjection({
    characters: [
      {
        chaId: 'c1',
        name: 'c',
        chats: [{ id: 'chat1', message: [{ chatId: 'm1', data: 'x'.repeat(200_000) }] }],
      },
    ],
  })
  const insert = db.prepare('INSERT INTO kv (key, value) VALUES (?, ?)')
  insert.run('assets/a.png', randomBytes(400_000))
  insert.run('config/x', randomBytes(10))
  db.exec("DELETE FROM kv WHERE key = 'config/x'")
  const usage = measureDatabasePages(db)
  const { page_count: pages, page_size: size } = db.prepare('SELECT * FROM pragma_page_count, pragma_page_size').get()
  expect(Object.values(usage).reduce((sum, n) => sum + n, 0)).toBe(pages * size)
  expect(usage.mainData).toBeGreaterThan(200_000)
  expect(usage.snapshots).toBeGreaterThan(300_000)
  expect(usage.assets).toBeGreaterThan(400_000)
  expect(usage.assets).toBeLessThan(500_000)
})
