// @vitest-environment node
import { gzipSync } from 'node:zlib'
import { Packr } from 'msgpackr'
import type { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { openDatabase } from './sqlite.js'
import { createChunkStore } from './chunkStore.js'
import { createAppDataStore } from './appDataStore.js'
import { createBookmarkStore } from './bookmarkStore.js'
import { createCanonicalStorage } from './canonicalStorage.js'
import { encodeRisuSaveLegacy } from './utils/risuSave.js'

const coldStub = (key: string) => [{ role: 'char', data: `\uEF01COLDSTORAGE\uEF01${key}` }]

function openStorage(db: DatabaseSync, logger = { info() {}, warn() {}, error() {} }) {
    db.exec('CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value BLOB NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0)')
    const kv = createChunkStore(db)
    const appDataStore = createAppDataStore(db)
    const storage = createCanonicalStorage({
        sqliteDb: db,
        kvGet: kv.getValue,
        kvSetChunked: kv.putValue,
        kvDel: kv.dropValue,
        kvDelPrefix: (prefix: string) => db.prepare('DELETE FROM kv WHERE key GLOB ?').run(`${prefix}*`),
        checkpointWal: () => null,
        appDataStore,
        bookmarkStore: createBookmarkStore(db),
        logger,
        scheduleBackupAndRotate() {},
        refreshTrashRetention() {},
    })
    return { kv, appDataStore, storage }
}

it('upgrades data written by earlier releases once: cold chats and numeric preset selection', async () => {
    using db = openDatabase(':memory:')
    const { kv, appDataStore, storage } = openStorage(db)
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
        botPresets: [{ id: 'preset-a' }, { id: 'preset-b' }],
        activePromptPresetId: 'preset-a',
    })
    // 2.1.7 rows still carry the numeric selection.
    db.prepare(`UPDATE root_fields SET field_key = 'botPresetsId', payload = ?, field_kind = 'value', collection = NULL
        WHERE field_key = 'activePromptPresetId'`).run(new Packr({ useRecords: false }).pack(1))
    kv.putValue('coldstorage/kept', gzipSync(JSON.stringify({ message: [{ role: 'char', data: 'restored' }] })))
    kv.putValue('coldstorage/broken', Buffer.from('invalid gzip'))
    kv.putValue('coldstorage/orphan', gzipSync('[]'))
    kv.putValue('assets/kept', Buffer.from('untouched'))
    const countKeys = (prefix: string) => db.prepare('SELECT COUNT(*) AS n FROM kv WHERE key GLOB ?').get(`${prefix}*`).n

    await storage.ensureCanonicalStorage()

    expect(appDataStore.getChatState('c1', 'kept')?.chat.message).toMatchObject([{ data: 'restored' }])
    expect(appDataStore.getChatState('c1', 'lost')?.chat.message).toEqual([])
    expect(appDataStore.getChatState('c1', 'broken')?.chat.message).toEqual([])
    expect(appDataStore.exportProjection({ includeMessages: false })).toMatchObject({ activePromptPresetId: 'preset-b' })
    expect(appDataStore.exportProjection({ includeMessages: false })).not.toHaveProperty('botPresetsId')
    expect(countKeys('coldstorage/')).toBe(0)
    expect(kv.getValue('assets/kept')).toEqual(Buffer.from('untouched'))

    const revision = appDataStore.getState().revision
    await openStorage(db).storage.ensureCanonicalStorage()
    expect(appDataStore.getState().revision).toBe(revision)
})

it('migrates a legacy database containing retired code triggers and logs the removed source once', async () => {
    using db = openDatabase(':memory:')
    const warnings: unknown[][] = []
    const { kv, appDataStore, storage } = openStorage(db, { info() {}, warn: (...args: unknown[]) => { warnings.push(args) }, error() {} })
    const codeTrigger = { comment: '', type: 'start', conditions: [], effect: [{ type: 'triggercode', code: 'old code' }] }
    kv.putValue('database/database.bin', Buffer.from(encodeRisuSaveLegacy({
        characters: [{ chaId: 'c1', name: 'Character', chats: [], triggerscript: [codeTrigger] }],
    })))

    await storage.ensureCanonicalStorage()

    expect(appDataStore.exportProjection({ includeMessages: false }).characters[0].triggerscript).toEqual([])
    expect(warnings).toEqual([['Removed retired V1 code trigger from character "Character"', 'old code']])
})
