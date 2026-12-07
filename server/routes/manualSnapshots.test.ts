import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installBackupRoutes } from './backup.js'
import { createManualSnapshotStore } from '../manualSnapshots.js'
import { db as sqliteDb, kvDel, kvGet, kvList, kvSet, kvSetChunked, kvSize, snapshotSetUsage, chunkStore, gcChunks } from '../db.js'
import { createAppDataStore } from '../appDataStore.js'
import { createBookmarkStore } from '../bookmarkStore.js'
import { createSnapshotService } from '../snapshots.js'
import { decodeSnapshotRecord } from '../snapshotFormat.js'
import { encodeRisuSave, encodeRisuSaveLegacy } from '../utils/risuSave.js'
import { setBackupNote } from '../backupNotes.js'

class CapturedResponse {
    jsonValue: any
    statusCode = 200
    headers: Record<string, string> = {}
    get writableEnded() { return this.jsonValue !== undefined }
    status(code: number) { this.statusCode = code; return this }
    json(value: unknown) { this.jsonValue = JSON.parse(JSON.stringify(value)); return this }
    setHeader(name: string, value: string) { this.headers[name.toLowerCase()] = value; return this }
}

let backupsDir: string

function installRoutes(snapshotWriter = kvSetChunked, snapshotReader = kvGet) {
    const appDataStore = createAppDataStore(sqliteDb)
    const bookmarkStore = createBookmarkStore(sqliteDb)
    const logger = { warn: vi.fn() }
    const snapshots = createSnapshotService({ sqliteDb, chunkStore, kvGet, kvSetChunked, kvDel, appDataStore, bookmarkStore, logger })
    const routes = new Map<string, (req: any, res: CapturedResponse) => Promise<unknown>>()
    const app: any = new Proxy({}, {
        get: (_target, method: string) => (path: string, ...callbacks: any[]) => {
            routes.set(`${method.toUpperCase()} ${path}`, callbacks.at(-1))
            return app
        },
    })
    const backupLocation = {
        backupState: { backupsDir },
        BACKUP_FILENAME_REGEX: /^risu-backup-\d+\.bin$/,
        DEFAULT_BACKUPS_DIR: backupsDir,
        BACKUP_PATH_CONFIG_KEY: 'test/backup-path',
    }
    const manualSnapshots = createManualSnapshotStore({
        sqliteDb,
        kvGet: snapshotReader,
        kvSet,
        kvSetChunked: snapshotWriter,
        kvDel,
        kvSize,
        kvList,
        backupLocation,
        logger,
    })
    installBackupRoutes(app, {
        snapshots,
        backupLocation,
        manualSnapshots,
        appDataStore,
        bookmarkStore,
        normalizeLegacyDatabaseProjection: (value: any) => ({ database: value }),
        syncTrashRetention() {},
        broadcastDatabaseInvalidated() {},
        broadcastBookmarksInvalidated() {},
        prepareDatabaseExport: async () => {},
        queueStorageOperation: async (operation: () => unknown) => operation(),
        checkAuth: async () => true,
        requireSyncClientId: () => true,
        savePath: join(backupsDir, 'save'),
        inlayDir: join(backupsDir, 'inlay'),
    } as any)
    const call = async (route: string, req: any = {}) => {
        const res = new CapturedResponse()
        await routes.get(route)!({ headers: {}, query: {}, body: {}, ...req }, res)
        return res.jsonValue
    }
    return {
        appDataStore, bookmarkStore, logger, manualSnapshots, snapshots,
        setDatabase: (value: any) => appDataStore.replaceFromProjection(value),
        promote: (key: string) => call('POST /api/database/snapshots/promote', { body: { key, note: 'preserved' } }),
        restoreAuto: (key: string) => call('POST /api/database/snapshots/restore', { body: { key } }),
        restoreManual: (filename: string) => call('POST /api/database/manual-snapshots/restore', { body: { filename } }),
        create: (note = '') => call('POST /api/database/manual-snapshots', { body: { note } }),
        list: async () => (await call('GET /api/database/manual-snapshots')).snapshots,
        remove: (filename: string) => call('DELETE /api/database/manual-snapshots', { query: { filename } }),
        updateNote: (filename: string, note: string) => call('PUT /api/backup/notes', { body: { kind: 'manual', id: filename, note } }),
        importLegacy: () => manualSnapshots.migrateLegacySnapshots(),
        setPath: (path: string) => call('PUT /api/backup/server/path', { body: { path } }),
    }
}

function syntheticDatabase(lastMessage: string, count = 400) {
    const message = Array.from({ length: count }, (_, index) => ({ chatId: `m${index}`, role: 'user', data: `synthetic message ${index} `.repeat(40) }))
    message.push({ chatId: 'last', role: 'char', data: lastMessage })
    return { characters: [{ chaId: 'c', chats: [{ id: 'chat', message }] }] }
}

beforeEach(() => {
    backupsDir = mkdtempSync(join(tmpdir(), 'manual-snapshots-'))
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
    const routes = installRoutes()
    routes.setDatabase(syntheticDatabase('first'))
    const first = (await routes.create()).snapshot
    routes.setDatabase(syntheticDatabase('second'))
    const second = (await routes.create('kept')).snapshot
    expect(await routes.updateNote(second.filename, 'updated')).toMatchObject({ note: 'updated' })

    const key = (snapshot: any) => `database/manual-${snapshot.filename}`
    const single = snapshotSetUsage([key(first)]).bytes
    expect(snapshotSetUsage([key(first), key(second)]).bytes).toBeLessThan(single * 1.5)
    expect((await routes.list()).map((snapshot: any) => snapshot.note)).toEqual(['updated', ''])
})

it('imports each legacy snapshot file once, retrying failures and keeping files and notes', async () => {
    const dir = join(backupsDir, 'snapshot')
    mkdirSync(dir)
    const file = join(dir, 'dbbackup-123.bin')
    writeFileSync(file, 'unreadable')
    setBackupNote(backupsDir, 'manual', 'dbbackup-123.bin', 'legacy note')
    const routes = installRoutes()
    await routes.importLegacy()
    expect(await routes.list()).toEqual([])

    writeFileSync(file, await encodeRisuSave(syntheticDatabase('legacy', 1)))
    await routes.importLegacy()
    expect(await routes.list()).toMatchObject([{ filename: 'dbbackup-123.bin', note: 'legacy note', timestamp: 12300 }])
    await routes.restoreManual('dbbackup-123.bin')
    expect(routes.appDataStore.exportProjection({ includeMessages: true })).toMatchObject(syntheticDatabase('legacy', 1))
    expect(existsSync(file)).toBe(true)

    const nextDirectory = mkdtempSync(join(tmpdir(), 'manual-snapshots-moved-'))
    try {
        mkdirSync(join(nextDirectory, 'snapshot'))
        writeFileSync(join(nextDirectory, 'snapshot', 'dbbackup-234.bin'), await encodeRisuSave(syntheticDatabase('other directory', 1)))
        await routes.setPath(nextDirectory)
        expect((await routes.list()).map((snapshot: any) => snapshot.filename)).toEqual(['dbbackup-234.bin', 'dbbackup-123.bin'])
        await routes.setPath(backupsDir)
    } finally {
        rmSync(nextDirectory, { recursive: true, force: true })
    }

    await routes.remove('dbbackup-123.bin')
    await routes.importLegacy()
    expect((await routes.list()).map((snapshot: any) => snapshot.filename)).toEqual(['dbbackup-234.bin'])
})

it('restores automatic and promoted snapshots with their captured bookmarks and reclaims deleted chunks', async () => {
    const routes = installRoutes()
    routes.setDatabase(syntheticDatabase('original'))
    const target = { characterId: 'c', chatId: 'chat', messageId: 'last' }
    routes.bookmarkStore.replaceDatabaseCompatibility({ characters: [] })
    routes.bookmarkStore.upsertBookmarkEntry({ ...target, name: 'captured bookmark' })
    const expected = routes.appDataStore.exportProjection({ includeMessages: true })
    routes.snapshots.createBackupAndRotate()
    const [key] = kvList('database/dbbackup-')
    routes.setDatabase(syntheticDatabase('changed'))
    routes.bookmarkStore.removeBookmarkEntry(target)

    await routes.restoreAuto(key)
    expect(routes.appDataStore.exportProjection({ includeMessages: true })).toEqual(expected)
    expect(routes.bookmarkStore.catalog().entries).toMatchObject([{ ...target, name: 'captured bookmark' }])

    routes.bookmarkStore.removeBookmarkEntry(target)
    const { snapshot } = await routes.promote(key)
    expect(kvGet(key)).toBeNull()
    routes.setDatabase(syntheticDatabase('changed again'))
    await routes.restoreManual(snapshot.filename)
    expect(routes.appDataStore.exportProjection({ includeMessages: true })).toEqual(expected)
    expect(routes.bookmarkStore.catalog().entries).toMatchObject([{ ...target, name: 'captured bookmark' }])

    await routes.remove(snapshot.filename)
    gcChunks()
    expect(snapshotSetUsage([key, `database/manual-${snapshot.filename}`]).bytes).toBe(0)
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
    const routes = installRoutes(writer)
    routes.bookmarkStore.replaceDatabaseCompatibility({ characters: [] })
    routes.bookmarkStore.saveCatalogSnapshot(autoKey, routes.bookmarkStore.catalog())
    await routes.importLegacy()
    expect(routes.logger.warn).toHaveBeenCalledOnce()
    expect(output).toHaveBeenCalledWith(expect.stringContaining('0/2 processed'))
    expect(output).toHaveBeenLastCalledWith(expect.stringMatching(/2\/2 processed.*1 failed/))
    expect(kvGet(autoKey)).toEqual(legacy)
    routes.appDataStore.replaceSnapshot(decodeSnapshotRecord(kvGet(completedKey)))
    expect(routes.appDataStore.getRootValue('activePromptPresetId')).toBe('preset')

    routes.snapshots.createBackupAndRotate()
    const nativeKey = kvList('database/dbbackup-').find(key => key !== autoKey && key !== completedKey)!
    const nativeBody = kvGet(nativeKey)
    const reader = vi.fn(kvGet)
    writer.mockClear()
    output.mockClear()
    await installRoutes(writer, reader).importLegacy()
    expect(output).toHaveBeenLastCalledWith(expect.stringMatching(/1\/1 processed.*complete/))
    expect(writer).toHaveBeenCalledTimes(1)
    expect(writer.mock.calls[0][0]).toBe(autoKey)
    expect(reader.mock.calls.some(([key]) => key === completedKey || key === nativeKey)).toBe(false)
    expect(kvGet(nativeKey)).toEqual(nativeBody)
    routes.appDataStore.replaceSnapshot(decodeSnapshotRecord(kvGet(autoKey)))
    expect(routes.appDataStore.getRootValue('activePromptPresetId')).toBe('preset')
    expect(routes.bookmarkStore.getSnapshotCatalog(autoKey)).toBeDefined()

    reader.mockClear()
    output.mockClear()
    await installRoutes(kvSetChunked, reader).importLegacy()
    expect(output).not.toHaveBeenCalled()
    expect(reader.mock.calls.some(([key]) => key.startsWith('database/dbbackup-'))).toBe(false)
    kvDel(autoKey)
    await routes.importLegacy()
    expect(kvGet(autoKey)).toBeNull()
})
