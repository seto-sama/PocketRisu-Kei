import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { installBackupRoutes } from './backup.js'
import { createManualSnapshotStore } from '../manualSnapshots.js'
import { db as sqliteDb, kvDel, kvGet, kvList, kvSet, kvSetChunked, kvSize, snapshotSetUsage } from '../db.js'
import { encodeRisuSave } from '../utils/risuSave.js'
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

let database: any
let backupsDir: string

function installRoutes() {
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
        kvGet,
        kvSet,
        kvSetChunked,
        kvDel,
        kvSize,
        backupLocation,
        logger: { warn() {} },
    })
    installBackupRoutes(app, {
        snapshots: { DB_BACKUP_PREFIX: 'database/dbbackup-', deleteSnapshotStateRows() {}, getSnapshotLimits: () => ({}) },
        backupLocation,
        manualSnapshots,
        appDataStore: { getState: () => ({ initialized: true }), exportProjection: () => structuredClone(database) },
        bookmarkStore: { projectDatabaseCompatibility() {} },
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
        create: (note = '') => call('POST /api/db/manual-snapshots', { body: { note } }),
        list: async () => (await call('GET /api/db/manual-snapshots')).snapshots,
        remove: (filename: string) => call('DELETE /api/db/manual-snapshots', { query: { filename } }),
        updateNote: (filename: string, note: string) => call('PUT /api/backup/notes', { body: { kind: 'manual', id: filename, note } }),
        importLegacy: () => manualSnapshots.importManualSnapshotFiles(),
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
    for (const prefix of ['database/manual-', 'manual-snapshot-note/', 'manual-snapshot-imported/']) {
        for (const key of kvList(prefix)) kvDel(key)
    }
    kvDel('test/backup-path')
    rmSync(backupsDir, { recursive: true, force: true })
})

it('stores manual snapshots as chunks shared with earlier snapshots', async () => {
    const routes = installRoutes()
    database = syntheticDatabase('first')
    const first = (await routes.create()).snapshot
    database = syntheticDatabase('second')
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
