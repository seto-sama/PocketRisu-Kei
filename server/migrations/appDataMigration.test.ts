// @vitest-environment node
import { openDatabase } from '../sqlite.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { migrateLegacyDatabaseBlob, runOnce } from './appDataMigration.js'
import { createAppDataStore } from '../appDataStore.js'

const LEGACY_KEY = 'database/database.bin'
const openDatabases: DatabaseSync[] = []

function sampleDatabase(label = 'legacy') {
    return {
        characters: [{
            chaId: 'character-1',
            name: label,
            chats: [{
                id: 'chat-1',
                name: 'chat',
                message: [
                    { chatId: 'message-1', role: 'user', data: '' },
                    { chatId: 'message-2', role: 'char', data: label },
                ],
            }],
        }],
        language: 'ko',
        enabled: false,
        future: { nested: [null, 0, ''] },
    }
}

function createHarness(source?: unknown) {
    const db = openDatabase(':memory:')
    openDatabases.push(db)
    const kv = new Map<string, Buffer>()
    if (source !== undefined) kv.set(LEGACY_KEY, Buffer.from(JSON.stringify(source)))
    const appDataStore = createAppDataStore(db)
    const decodeLegacyBlob = vi.fn(async (bytes: Uint8Array) => JSON.parse(Buffer.from(bytes).toString('utf8')))
    const migrate = (overrides: Record<string, unknown> = {}) => migrateLegacyDatabaseBlob({
        db,
        appDataStore,
        kvGet: (key: string) => kv.get(key),
        kvSetChunked: (key: string, value: Buffer) => { kv.set(key, value) },
        kvDel: (key: string) => { kv.delete(key) },
        decodeLegacyBlob,
        normalizeProjection: (value: unknown) => JSON.parse(JSON.stringify(value)),
        ...overrides,
    })
    return { db, kv, appDataStore, decodeLegacyBlob, migrate }
}

afterEach(() => {
    while (openDatabases.length > 0) openDatabases.pop()?.close()
})

describe('2.0.2 database blob migration', () => {
    it('installs the verified projection, keeps a recovery copy and removes the blob', async () => {
        const source = sampleDatabase()
        const harness = createHarness(source)

        await harness.migrate()

        expect(harness.appDataStore.exportProjection()).toEqual(source)
        expect(harness.kv.has(LEGACY_KEY)).toBe(false)
        const [backupKey] = [...harness.kv.keys()]
        expect(backupKey).toMatch(/^migration-backup\/pre-relational-[0-9a-f]{16}\.bin$/)
        expect(JSON.parse(harness.kv.get(backupKey)!.toString('utf8'))).toEqual(source)
    })

    it('rolls back and keeps the blob when the installed rows do not match', async () => {
        const harness = createHarness(sampleDatabase())
        const store = harness.appDataStore
        const mismatching = { ...store, exportProjection: () => ({ ...store.exportProjection(), language: 'mismatch' }) }

        await expect(harness.migrate({ appDataStore: mismatching })).rejects.toThrow('did not match')

        expect(store.getState()).toMatchObject({ initialized: false, revision: 0 })
        expect(harness.kv.has(LEGACY_KEY)).toBe(true)
    })

    it('keeps existing relational rows and drops a leftover blob without decoding it', async () => {
        const harness = createHarness(sampleDatabase('stale'))
        const canonical = sampleDatabase('relational')
        harness.appDataStore.replaceFromProjection(canonical)

        await harness.migrate()

        expect(harness.decodeLegacyBlob).not.toHaveBeenCalled()
        expect(harness.appDataStore.exportProjection()).toEqual(canonical)
        expect(harness.kv.size).toBe(0)
    })
})

it('runs a data migration once and retries it after a failure', () => {
    const { db } = createHarness()
    const migrate = vi.fn()
        .mockImplementationOnce(() => { throw new Error('interrupted') })
        .mockImplementation(() => {})

    expect(() => runOnce(db, 'step', migrate)).toThrow('interrupted')
    runOnce(db, 'step', migrate)
    runOnce(db, 'step', migrate)

    expect(migrate).toHaveBeenCalledTimes(2)
})
