// @vitest-environment node
import { gzipSync } from 'node:zlib'
import { expect, it } from 'vitest'
import { openDatabase } from './sqlite.js'
import { createChunkStore } from './chunkStore.js'
import { createAppDataStore } from './appDataStore.js'
import { createBookmarkStore } from './bookmarkStore.js'
import { createCanonicalStorage } from './canonicalStorage.js'
import { encodeRisuSaveLegacy } from './utils/risuSave.js'

const coldStub = (key: string) => [{ role: 'char', data: `COLDSTORAGE${key}` }]

it('restores chats left cold by older releases once at startup and drops the cold entries', async () => {
    using db = openDatabase(':memory:')
    db.exec('CREATE TABLE kv (key TEXT PRIMARY KEY, value BLOB NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0)')
    const kv = createChunkStore(db)
    const appDataStore = createAppDataStore(db)
    appDataStore.replaceFromProjection({
        characters: [{
            chaId: 'c1',
            name: 'Character',
            chats: [
                { id: 'kept', name: 'Old chat', message: coldStub('kept') },
                { id: 'lost', name: 'Lost chat', message: coldStub('missing') },
                { id: 'broken', name: 'Broken chat', message: coldStub('broken') },
            ],
        }],
    })
    kv.putValue('coldstorage/kept', gzipSync(JSON.stringify({ message: [{ role: 'char', data: 'restored' }] })))
    kv.putValue('coldstorage/broken', Buffer.from('invalid gzip'))
    kv.putValue('coldstorage/orphan', gzipSync('[]'))
    kv.putValue('assets/kept', Buffer.from('untouched'))

    const countKeys = (prefix: string) => db.prepare('SELECT COUNT(*) AS n FROM kv WHERE key GLOB ?').get(`${prefix}*`).n
    const storage = createCanonicalStorage({
        sqliteDb: db,
        kvGet: kv.getValue,
        kvSetChunked: kv.putValue,
        kvDel: kv.dropValue,
        kvCount: countKeys,
        kvDelPrefix: (prefix: string) => db.prepare('DELETE FROM kv WHERE key GLOB ?').run(`${prefix}*`),
        checkpointWal: () => null,
        appDataStore,
        bookmarkStore: createBookmarkStore(db),
        logger: { info() {}, warn() {}, error() {} },
        scheduleBackupAndRotate() {},
        refreshTrashRetention() {},
    })
    await storage.ensureCanonicalStorage()

    expect(appDataStore.getChatState('c1', 'kept')?.chat.message).toMatchObject([{ data: 'restored' }])
    expect(appDataStore.getChatState('c1', 'lost')?.chat.message).toEqual([])
    expect(appDataStore.getChatState('c1', 'broken')?.chat.message).toEqual([])
    expect(countKeys('coldstorage/')).toBe(0)
    expect(kv.getValue('assets/kept')).toEqual(Buffer.from('untouched'))
    const revision = appDataStore.getState().revision
    await storage.ensureCanonicalStorage()
    expect(appDataStore.getState().revision).toBe(revision)
})

it('migrates a legacy database containing retired code triggers and logs the removed source once', async () => {
    using db = openDatabase(':memory:')
    db.exec('CREATE TABLE kv (key TEXT PRIMARY KEY, value BLOB NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0)')
    const kv = createChunkStore(db)
    const warnings: unknown[][] = []
    const logger = { info() {}, warn: (...args: unknown[]) => { warnings.push(args) }, error() {} }
    const appDataStore = createAppDataStore(db)
    const codeTrigger = { comment: '', type: 'start', conditions: [], effect: [{ type: 'triggercode', code: 'old code' }] }
    kv.putValue('database/database.bin', Buffer.from(encodeRisuSaveLegacy({
        characters: [{ chaId: 'c1', name: 'Character', chats: [], triggerscript: [codeTrigger] }],
    })))
    const storage = createCanonicalStorage({
        sqliteDb: db,
        kvGet: kv.getValue,
        kvSetChunked: kv.putValue,
        kvDel: kv.dropValue,
        kvCount: () => 0,
        kvDelPrefix() {},
        checkpointWal: () => null,
        appDataStore,
        bookmarkStore: createBookmarkStore(db),
        logger,
        scheduleBackupAndRotate() {},
        refreshTrashRetention() {},
    })
    await storage.ensureCanonicalStorage()

    expect(appDataStore.exportProjection({ includeMessages: false }).characters[0].triggerscript).toEqual([])
    expect(warnings).toEqual([['Removed retired V1 code trigger from character "Character"', 'old code']])
})
