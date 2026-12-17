// @vitest-environment node
import { randomBytes } from 'node:crypto'
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { openDatabase } from './sqlite.js'
import { createAppDataStore } from './appDataStore.js'
import { createChunkStore } from './chunkStore.js'
import { categorizeSaveTree, measureDatabasePages, measureSaveTree } from './storageUsage.js'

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

it('splits save/ by top-level entry, skipping excluded backups and unreadable folders only', async () => {
  const save = await mkdtemp(join(tmpdir(), 'storage-usage-'))
  const locked = join(save, 'locked')
  try {
    for (const [file, bytes] of [
      ['risuai.db', 7],
      ['inlays/a', 10],
      ['drive/b', 20],
      ['backups/c', 30],
      ['misc', 5],
      ['locked/x', 40],
    ] as const) {
      await mkdir(join(save, file, '..'), { recursive: true })
      await writeFile(join(save, file), Buffer.alloc(bytes))
    }
    await chmod(locked, 0)
    const sizes = await measureSaveTree(save, { exclude: join(save, 'backups') })
    expect(categorizeSaveTree(sizes, { database: ['risuai.db'], logs: ['revenant'] })).toEqual({
      database: 7,
      inlays: 10,
      logs: 0,
      drive: 20,
      other: 5,
    })
  } finally {
    await chmod(locked, 0o755)
    await rm(save, { recursive: true, force: true })
  }
})
