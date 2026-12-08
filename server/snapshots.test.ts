import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createBackupSettings } from './backupSettings.js'
import { db as sqliteDb, kvDel, kvGet, kvList, kvSet, kvSetChunked, kvSize, snapshotSetUsage, chunkStore, gcChunks } from './db.js'
import { createAppDataStore } from './appDataStore.js'
import { createBookmarkStore } from './bookmarkStore.js'
import { createSnapshotService } from './snapshots.js'
import { decodeSnapshotRecord } from './snapshotFormat.js'
import { encodeRisuSave, encodeRisuSaveLegacy } from './utils/risuSave.js'
import { setBackupNote } from './backupNotes.js'

let backupsDir: string

function createServices(snapshotWriter = kvSetChunked, snapshotReader = kvGet) {
    const appDataStore = createAppDataStore(sqliteDb)
    const bookmarkStore = createBookmarkStore(sqliteDb)
    const logger = { warn: vi.fn() }
    const backupLocation = {
        backupState: { backupsDir },
        DEFAULT_BACKUPS_DIR: backupsDir,
        BACKUP_PATH_CONFIG_KEY: 'test/backup-path',
    }
    const dependencies = {
        sqliteDb, chunkStore, kvGet: snapshotReader, kvSet, kvSetChunked: snapshotWriter,
        kvDel, kvSize, kvList, snapshotSetUsage, backupLocation, logger, appDataStore, bookmarkStore,
        normalizeLegacyDatabaseProjection: (value: any) => ({ database: value }),
        syncTrashRetention() {},
        prepareDatabaseExport: async () => {},
        queueStorageOperation: async (operation: () => unknown) => operation(),
    }
    const snapshots = createSnapshotService(dependencies)
    const settings = createBackupSettings({ ...dependencies, snapshots })
    return { ...snapshots, appDataStore, bookmarkStore, logger,
        setPath: (path: string) => settings.patch({ directory: { path } }),
    }
}

function syntheticDatabase(lastMessage: string, count = 400) {
    const message = Array.from({ length: count }, (_, index) => ({ chatId: `m${index}`, role: 'user', data: `synthetic message ${index} `.repeat(40) }))
    message.push({ chatId: 'last', role: 'char', data: lastMessage })
    return { characters: [{ chaId: 'c', chats: [{ id: 'chat', message }] }] }
}

beforeEach(() => {
    backupsDir = mkdtempSync(join(tmpdir(), 'manual-snapshots-'))
    createAppDataStore(sqliteDb).replaceFromProjection({ characters: [] })
    createBookmarkStore(sqliteDb).replaceCatalog({ entries: [] })
})

afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    for (const prefix of ['database/manual-', 'database/dbbackup-', 'manual-snapshot-note/', 'manual-snapshot-imported/']) {
        for (const key of kvList(prefix)) kvDel(key)
    }
    kvDel('test/backup-path')
    kvDel('migration/snapshots-2.4.1')
    rmSync(backupsDir, { recursive: true, force: true })
})

it('stores manual snapshots as chunks shared with earlier snapshots', async () => {
    const fixture = createServices()
    fixture.appDataStore.replaceFromProjection(syntheticDatabase('first'))
    const first = await fixture.create()
    fixture.appDataStore.replaceFromProjection(syntheticDatabase('second'))
    const second = await fixture.create('kept')
    expect(await fixture.setNote('manual', second.id, 'updated')).toMatchObject({ note: 'updated' })

    const key = (snapshot: any) => `database/manual-${snapshot.id}`
    const single = snapshotSetUsage([key(first)]).bytes
    expect(snapshotSetUsage([key(first), key(second)]).bytes).toBeLessThan(single * 1.5)
    expect([...fixture.list('manual')].map((snapshot: any) => snapshot.note)).toEqual(['updated', ''])
})

it('imports each legacy snapshot file once, retrying failures and keeping files and notes', async () => {
    const dir = join(backupsDir, 'snapshot')
    mkdirSync(dir)
    const file = join(dir, 'dbbackup-123.bin')
    writeFileSync(file, 'unreadable')
    setBackupNote(backupsDir, 'manual', 'dbbackup-123.bin', 'legacy note')
    const fixture = createServices()
    await fixture.migrateLegacySnapshots()
    expect([...fixture.list('manual')]).toEqual([])

    writeFileSync(file, await encodeRisuSave(syntheticDatabase('legacy', 1)))
    await fixture.migrateLegacySnapshots()
    expect([...fixture.list('manual')]).toMatchObject([{ id: 'dbbackup-123.bin', note: 'legacy note', timestamp: 12300 }])
    await fixture.restore('manual', 'dbbackup-123.bin')
    expect(fixture.appDataStore.exportProjection({ includeMessages: true })).toMatchObject(syntheticDatabase('legacy', 1))
    expect(existsSync(file)).toBe(true)

    const nextDirectory = mkdtempSync(join(tmpdir(), 'manual-snapshots-moved-'))
    try {
        mkdirSync(join(nextDirectory, 'snapshot'))
        writeFileSync(join(nextDirectory, 'snapshot', 'dbbackup-234.bin'), await encodeRisuSave(syntheticDatabase('other directory', 1)))
        await fixture.setPath(nextDirectory)
        expect([...fixture.list('manual')].map((snapshot: any) => snapshot.id)).toEqual(['dbbackup-234.bin', 'dbbackup-123.bin'])
        await fixture.setPath(backupsDir)
    } finally {
        rmSync(nextDirectory, { recursive: true, force: true })
    }

    await fixture.remove('manual', 'dbbackup-123.bin')
    await fixture.migrateLegacySnapshots()
    expect([...fixture.list('manual')].map((snapshot: any) => snapshot.id)).toEqual(['dbbackup-234.bin'])
})

it('restores automatic and promoted snapshots with their captured bookmarks and reclaims deleted chunks', async () => {
    const fixture = createServices()
    fixture.appDataStore.replaceFromProjection(syntheticDatabase('original'))
    const target = { characterId: 'c', chatId: 'chat', messageId: 'last' }
    fixture.bookmarkStore.upsertBookmarkEntry({ ...target, name: 'captured bookmark' })
    const expected = fixture.appDataStore.exportProjection({ includeMessages: true })
    fixture.createBackupAndRotate()
    const [key] = kvList('database/dbbackup-')
    fixture.appDataStore.replaceFromProjection(syntheticDatabase('changed'))
    fixture.bookmarkStore.removeBookmarkEntry(target)

    await fixture.restore('automatic', key.slice('database/'.length))
    expect(fixture.appDataStore.exportProjection({ includeMessages: true })).toEqual(expected)
    expect(fixture.bookmarkStore.catalog().entries).toMatchObject([{ ...target, name: 'captured bookmark' }])

    fixture.bookmarkStore.removeBookmarkEntry(target)
    const snapshot = await fixture.setNote('automatic', key.slice('database/'.length), 'preserved')
    expect(kvGet(key)).toBeNull()
    fixture.appDataStore.replaceFromProjection(syntheticDatabase('changed again'))
    await fixture.restore('manual', snapshot.id)
    expect(fixture.appDataStore.exportProjection({ includeMessages: true })).toEqual(expected)
    expect(fixture.bookmarkStore.catalog().entries).toMatchObject([{ ...target, name: 'captured bookmark' }])

    await fixture.remove('manual', snapshot.id)
    gcChunks()
    expect(snapshotSetUsage([key, `database/manual-${snapshot.id}`]).bytes).toBe(0)
    expect(sqliteDb.prepare('SELECT COUNT(*) AS n FROM bones').get().n).toBe(0)
})

it('retries failed snapshot conversions and skips stored bodies after a successful migration across restarts', async () => {
    vi.stubEnv('TERM', 'dumb')
    const output = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const autoKey = 'database/dbbackup-101.bin'
    const completedKey = 'database/dbbackup-102.bin'
    const database = { ...syntheticDatabase('legacy'), botPresets: [{ id: 'preset' }], botPresetsId: 0 }
    const legacy = Buffer.from(encodeRisuSaveLegacy(database))
    kvSetChunked(autoKey, legacy)
    kvSetChunked(completedKey, legacy)
    const writer = vi.fn(kvSetChunked).mockImplementationOnce((key, value) => {
        kvSetChunked(key, value)
        throw new Error('interrupted write')
    })
    const fixture = createServices(writer)
    fixture.bookmarkStore.upsertBookmarkEntry({ characterId: 'c', chatId: 'chat', messageId: 'last', name: 'legacy bookmark' })
    sqliteDb.prepare('INSERT INTO bookmark_snapshots(snapshot_key, catalog_json) VALUES (?, ?)')
        .run(autoKey, JSON.stringify({ ...fixture.bookmarkStore.catalog(), tags: [{ id: 'tag-1', name: 'Legacy tag' }] }))
    await fixture.migrateLegacySnapshots()
    expect(fixture.logger.warn).toHaveBeenCalledOnce()
    expect(output).toHaveBeenCalledWith(expect.stringContaining('0/2 processed'))
    expect(output).toHaveBeenLastCalledWith(expect.stringMatching(/2\/2 processed.*1 failed/))
    expect(kvGet(autoKey)).toEqual(legacy)
    fixture.appDataStore.replaceSnapshot(decodeSnapshotRecord(kvGet(completedKey)))
    expect(fixture.appDataStore.getRootValue('activePromptPresetId')).toBe('preset')

    fixture.createBackupAndRotate()
    const nativeKey = kvList('database/dbbackup-').find(key => key !== autoKey && key !== completedKey)!
    const nativeBody = kvGet(nativeKey)
    const reader = vi.fn(kvGet)
    output.mockClear()
    await createServices(writer, reader).migrateLegacySnapshots()
    expect(output).toHaveBeenLastCalledWith(expect.stringMatching(/1\/1 processed.*complete/))
    expect(reader.mock.calls.some(([key]) => key === completedKey || key === nativeKey)).toBe(false)
    expect(kvGet(nativeKey)).toEqual(nativeBody)
    fixture.appDataStore.replaceSnapshot(decodeSnapshotRecord(kvGet(autoKey)))
    expect(fixture.appDataStore.getRootValue('activePromptPresetId')).toBe('preset')
    expect(fixture.bookmarkStore.getSnapshotCatalog(autoKey)).toBeDefined()

    reader.mockClear()
    output.mockClear()
    await createServices(kvSetChunked, reader).migrateLegacySnapshots()
    expect(output).not.toHaveBeenCalled()
    expect(reader.mock.calls.some(([key]) => key.startsWith('database/dbbackup-'))).toBe(false)
    await fixture.restore('automatic', autoKey.slice('database/'.length))
    expect(fixture.bookmarkStore.catalog().entries).toMatchObject([{ name: 'legacy bookmark' }])
    expect(fixture.appDataStore.getRootValue('bookmarkTags')).toEqual([{ id: 'tag-1', name: 'Legacy tag' }])
    await fixture.remove('automatic', autoKey.slice('database/'.length))
    expect(fixture.bookmarkStore.getSnapshotCatalog(autoKey)).toBeUndefined()
    await fixture.migrateLegacySnapshots()
    expect(kvGet(autoKey)).toBeNull()
})
