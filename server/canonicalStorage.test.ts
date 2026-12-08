// @vitest-environment node
import { gzipSync } from 'node:zlib'
import fs from 'node:fs/promises'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Packr } from 'msgpackr'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it, vi } from 'vitest'
import { openDatabase } from './sqlite.js'
import { createChunkStore } from './chunkStore.js'
import { createAppDataStore } from './appDataStore.js'
import { createBookmarkStore } from './bookmarkStore.js'
import { createCanonicalStorage } from './canonicalStorage.js'
import { encodeRisuSaveLegacy } from './utils/risuSave.js'
import { runOnce } from './migrations/appDataMigration.js'
import { decodeSnapshotRecord } from './snapshotFormat.js'
import { createSnapshotService } from './snapshots.js'

const coldStub = (key: string) => [{ role: 'char', data: `\uEF01COLDSTORAGE\uEF01${key}` }]

afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
})

function openStorage(db: DatabaseSync, logger = { info() {}, warn() {}, error() {} }, backupsDir?: string) {
    db.exec('CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value BLOB NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0)')
    const kv = createChunkStore(db)
    const appDataStore = createAppDataStore(db)
    const snapshots = backupsDir ? createSnapshotService({
        sqliteDb: db,
        kvGet: kv.getValue,
        kvSet: kv.putValue,
        kvSetChunked: kv.putValue,
        kvDel: kv.dropValue,
        kvSize: kv.sizeValue,
        kvList: (prefix: string) => db.prepare('SELECT key FROM kv WHERE key LIKE ?').all(`${prefix}%`).map((row: any) => row.key),
        backupLocation: { backupState: { backupsDir } },
        logger,
    }) : { migrateLegacySnapshots: async () => {} }
    const storage = createCanonicalStorage({
        sqliteDb: db,
        kvGet: kv.getValue,
        kvSetChunked: kv.putValue,
        kvDel: kv.dropValue,
        kvDelPrefix: (prefix: string) => db.prepare('DELETE FROM kv WHERE key GLOB ?').run(`${prefix}*`),
        checkpointWal: () => null,
        appDataStore,
        snapshots,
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

it('converts legacy blob triggers before verification and logs retired code once', async () => {
    using db = openDatabase(':memory:')
    const warnings: unknown[][] = []
    const { kv, appDataStore, storage } = openStorage(db, { info() {}, warn: (...args: unknown[]) => { warnings.push(args) }, error() {} })
    const codeTrigger = { comment: '', type: 'start', conditions: [], effect: [{ type: 'triggercode', code: 'old code' }] }
    const legacyTrigger = { comment: 'Legacy', type: 'output', conditions: [], effect: [{ type: 'stop' }] }
    kv.putValue('database/database.bin', Buffer.from(encodeRisuSaveLegacy({
        characters: [{ chaId: 'c1', name: 'Character', chats: [], triggerscript: [codeTrigger, legacyTrigger] }],
    })))

    await storage.ensureCanonicalStorage()

    expect(appDataStore.exportProjection({ includeMessages: false }).characters[0].triggerscript).toMatchObject([
        { effect: [{ type: 'v2Header' }] },
        { comment: 'Legacy', effect: [{ type: 'v2StopPromptSending' }] },
    ])
    expect(warnings).toEqual([['Removed retired V1 code trigger from character "Character"', 'old code']])
})

it('upgrades existing relational triggers once after earlier migrations, preserving chat bodies and malformed records', async () => {
    vi.stubEnv('TERM', 'dumb')
    const output = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    using db = openDatabase(':memory:')
    const { appDataStore, storage } = openStorage(db)
    const character = { name: 'Synthetic', triggerscript: [{
        comment: 'Legacy', type: 'manual', conditions: [], effect: [{ type: 'setvar', var: 'counter', operator: '=', value: '1' }],
    }], customField: 'kept' }
    const malformed = { name: 'Malformed', triggerscript: [{ comment: '', type: 'manual', effect: [] }] }
    const module = { id: 'synthetic-module', name: 'Module', trigger: [
        { comment: '', type: 'manual', conditions: [], effect: [{ type: 'v2Header', code: '', indent: 0 }] },
        { comment: 'Count', type: 'manual', conditions: [], effect: [{ type: 'v2GetLorebookCount', outputVar: 'count', indent: 0 }] },
    ] }
    appDataStore.replaceFromProjection({
        characters: [
            { chaId: 'c1', chats: [{ id: 'chat', message: [{ chatId: 'm1', role: 'user', data: 'Synthetic message' }] }] },
            { chaId: 'c2', chats: [] },
        ],
        modules: [{ id: module.id }],
    })
    // Represent rows saved by the prior release, bypassing today's write normalization.
    const packer = new Packr({ useRecords: false })
    db.prepare('UPDATE characters SET payload = ? WHERE character_id = ?').run(packer.pack(character), 'c1')
    db.prepare('UPDATE characters SET payload = ? WHERE character_id = ?').run(packer.pack(malformed), 'c2')
    db.prepare('UPDATE modules SET payload = ? WHERE item_key = ?').run(packer.pack(module), module.id)
    runOnce(db, 'released-data-upgrade', () => {})
    const chatBefore = appDataStore.getChatState('c1', 'chat')

    await storage.ensureCanonicalStorage()

    expect(output).toHaveBeenCalledWith(expect.stringMatching(/Trigger scripts: 0\/3 processed/))
    expect(output).toHaveBeenLastCalledWith(expect.stringMatching(/Trigger scripts: 3\/3 processed.*complete/))
    const stored = appDataStore.exportProjection({ includeMessages: false })
    expect(stored.characters[0]).toMatchObject({ customField: 'kept', triggerscript: [
        { effect: [{ type: 'v2Header' }] }, { effect: [{ type: 'v2SetVar', var: 'counter' }] },
    ] })
    expect(stored.characters[1].triggerscript).toEqual(malformed.triggerscript)
    expect(stored.modules[0].trigger[1].effect[0].type).toBe('v2GetLorebookCountNew')
    expect(appDataStore.getChatState('c1', 'chat')).toEqual(chatBefore)
    const revision = appDataStore.getState().revision
    output.mockClear()
    await openStorage(db).storage.ensureCanonicalStorage()
    expect(appDataStore.getState().revision).toBe(revision)
    expect(output).not.toHaveBeenCalled()
})

it('moves stored bookmark tag names into settings once and keeps their bindings', async () => {
    using db = openDatabase(':memory:')
    const { appDataStore, storage } = openStorage(db)
    appDataStore.replaceFromProjection({
        characters: [{ chaId: 'c1', chats: [{ id: 'chat', message: [{ chatId: 'm1', role: 'user', data: 'Synthetic' }] }] }],
    })
    runOnce(db, 'released-data-upgrade', () => {})
    db.exec(`CREATE TABLE bookmark_tags (id TEXT PRIMARY KEY, name TEXT NOT NULL, sort_order INTEGER NOT NULL);
        INSERT INTO bookmark_tags VALUES ('tag-1', 'Synthetic tag', 0);
        INSERT INTO bookmarks VALUES ('c1', 'chat', 'm1', 0, NULL, 'Synthetic');
        INSERT INTO bookmark_tag_bindings VALUES ('c1', 'chat', 'm1', 'tag-1');`)

    await storage.ensureCanonicalStorage()

    expect(appDataStore.getRootValue('bookmarkTags')).toEqual([{ id: 'tag-1', name: 'Synthetic tag' }])
    expect(createBookmarkStore(db).catalog().entries[0].tagIds).toEqual(['tag-1'])
    expect(db.prepare(`SELECT 1 FROM sqlite_master WHERE name = 'bookmark_tags'`).get()).toBeUndefined()
})

it('retries failed snapshot directory reads and imports legacy files during startup', async () => {
    using db = openDatabase(':memory:')
    const backupsDir = mkdtempSync(join(tmpdir(), 'snapshot-startup-'))
    try {
        const directory = join(backupsDir, 'snapshot')
        mkdirSync(directory)
        const filename = 'dbbackup-123.bin'
        const file = join(directory, filename)
        const database = { characters: [{ chaId: 'synthetic-character', chats: [] }] }
        writeFileSync(file, encodeRisuSaveLegacy(database))
        const { storage, kv, appDataStore } = openStorage(db, undefined, backupsDir)

        const directoryRead = vi.spyOn(fs, 'readdir').mockRejectedValueOnce(new Error('Synthetic directory read failure'))
        await expect(storage.ensureCanonicalStorage()).rejects.toThrow('Synthetic directory read failure')
        directoryRead.mockRestore()
        await storage.ensureCanonicalStorage()

        appDataStore.replaceSnapshot(decodeSnapshotRecord(kv.getValue(`database/manual-${filename}`)))
        expect(appDataStore.exportProjection({ includeMessages: true })).toEqual(database)
        expect(existsSync(file)).toBe(true)
    } finally {
        rmSync(backupsDir, { recursive: true, force: true })
    }
})
