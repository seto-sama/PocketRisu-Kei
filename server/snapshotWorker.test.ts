// @vitest-environment node
import { openDatabase } from './sqlite.js'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { once } from 'node:events'
import { Worker } from 'node:worker_threads'
import { afterEach, describe, expect, it } from 'vitest'
import { createAppDataStore } from './appDataStore.js'
import { createBookmarkStore } from './bookmarkStore.js'
import { createChunkStore } from './chunkStore.js'
import { createRelationalSnapshot, trimSnapshots } from './snapshotWorker.js'
import { decodeSnapshot } from './snapshotFormat.js'

const directories: string[] = []

async function createFixture() {
    const directory = await mkdtemp(path.join(tmpdir(), 'snapshot-worker-'))
    directories.push(directory)
    const dbPath = path.join(directory, 'risuai.db')
    const db = openDatabase(dbPath)
    db.exec('PRAGMA journal_mode = WAL')
    db.exec(`
      CREATE TABLE kv (
        key TEXT PRIMARY KEY,
        value BLOB NOT NULL,
        updated_at INTEGER NOT NULL
      )
    `)
    createChunkStore(db)
    const appDataStore = createAppDataStore(db)
    appDataStore.replaceFromProjection({
        characters: [{
            chaId: 'character-1',
            name: 'Worker',
            chats: [{
                id: 'chat-1',
                name: 'Background snapshot',
                message: Array.from({ length: 20 }, (_, index) => ({
                    chatId: `message-${index}`,
                    role: index % 2 ? 'char' : 'user',
                    data: `payload-${index}`.repeat(20),
                })),
            }],
        }],
    })
    db.close()
    return dbPath
}

afterEach(async () => {
    await Promise.all(directories.splice(0).map(directory =>
        rm(directory, { recursive: true, force: true })))
})

describe('relational snapshot worker', () => {
    it('creates an internal snapshot and rotates it by count', async () => {
        const dbPath = await createFixture()
        const options = {
            dbPath,
            prefix: 'database/dbbackup-',
            maxCount: 1,
            maxBytes: 1024 * 1024,
        }

        const first = createRelationalSnapshot(options)
        const second = createRelationalSnapshot(options)

        const db = openDatabase(dbPath)
        const chunkStore = createChunkStore(db)
        const rows = db.prepare(`
          SELECT key FROM kv WHERE key LIKE 'database/dbbackup-%'
        `).all() as Array<{ key: string }>
        expect(rows).toHaveLength(1)
        expect(rows[0].key).toBe(second.key)
        expect(second.trim.removed).toBe(1)
        const decoded = decodeSnapshot(chunkStore.getValue(second.key))
        const bookmarkStore = createBookmarkStore(db)
        const appDataStore = createAppDataStore(db)
        const expected = appDataStore.exportProjection({ includeMessages: true })
        appDataStore.replaceFromProjection({ characters: [] })
        bookmarkStore.stripDatabaseCompatibility(decoded)
        appDataStore.replaceFromProjection(decoded)
        expect(appDataStore.exportProjection({ includeMessages: true })).toEqual(expected)
        expect(bookmarkStore.restoreSnapshot(first.key)).toBe(false)
        expect(bookmarkStore.restoreSnapshot(second.key)).toBe(true)
        db.close()
    })

    it('counts a chunk repeated within one snapshot once against the byte limit', async () => {
        const dbPath = await createFixture()
        const db = openDatabase(dbPath)
        const chunkStore = createChunkStore(db, { threshold: 256 })
        createBookmarkStore(db)
        const keys = ['database/dbbackup-2.bin', 'database/dbbackup-1.bin']
        // Uniform bytes produce repeated chunks, so physical cost is below logical size.
        const values = [Buffer.alloc(256 * 1024, 7), Buffer.alloc(5000, 3)]
        keys.forEach((key, index) => chunkStore.putValue(key, values[index]))
        const markerAndRawBytes = db.prepare(
            `SELECT SUM(LENGTH(value)) AS n FROM kv WHERE key IN (${keys.map(() => '?').join(', ')})`,
        ).get(...keys).n
        const uniqueChunkBytes = db.prepare(`
            SELECT SUM(LENGTH(data)) AS n FROM bones
            WHERE hash IN (SELECT hash FROM skeletons WHERE manifest_key IN (${keys.map(() => '?').join(', ')}))
        `).get(...keys).n
        const budget = markerAndRawBytes + uniqueChunkBytes
        expect(budget).toBeLessThan(values[0].length)

        trimSnapshots(db, chunkStore, 'database/dbbackup-', 10, budget)

        keys.forEach((key, index) => expect(chunkStore.getValue(key)).toEqual(values[index]))
        db.close()
    })

    it('runs in its own thread', async () => {
        const dbPath = await createFixture()
        const worker = new Worker(new URL('./snapshotWorker.js', import.meta.url), {
            workerData: { dbPath, prefix: 'database/dbbackup-', maxCount: 1, maxBytes: 1024 * 1024 },
        })
        const [message] = await once(worker, 'message')
        await once(worker, 'exit')
        expect(message).toMatchObject({ ok: true })
    })
})
