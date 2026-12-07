import fs from 'node:fs/promises'
import { mkdtempSync, mkdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installMaintenanceRoutes } from './maintenance.js'
import { installBackupRoutes } from './backup.js'
import { db as sqliteDb, kvSet, kvDel, kvGet, kvSetChunked, kvSize, kvList } from '../db.js'
import { createManualSnapshotStore } from '../manualSnapshots.js'

type Deferred<T> = { promise: Promise<T>, resolve: (value: T) => void }

function deferred<T = void>(): Deferred<T> {
    let resolve!: (value: T) => void
    const promise = new Promise<T>(done => { resolve = done })
    return { promise, resolve }
}

class CapturedResponse {
    chunks: string[] = []
    jsonValue: unknown
    ended = false
    headers: Record<string, string> = {}
    onWrite?: () => void

    get writableEnded() { return this.ended }

    write(chunk: string | Buffer) {
        this.chunks.push(String(chunk))
        this.onWrite?.()
        return true
    }

    end(chunk?: string | Buffer) {
        if (chunk !== undefined) this.chunks.push(String(chunk))
        this.ended = true
        return this
    }

    json(value: unknown) {
        this.jsonValue = JSON.parse(JSON.stringify(value))
        this.ended = true
        return this
    }

    setHeader(name: string, value: string) {
        this.headers[name.toLowerCase()] = value
        return this
    }

    flushHeaders() {
        return this
    }

    records() {
        return this.chunks.join('').split('\n').filter(Boolean).map(line => JSON.parse(line))
    }

}

function captureRoutes(register: (app: any) => void) {
    const routes = new Map<string, (req: any, res: CapturedResponse) => Promise<unknown>>()
    let app: any
    app = new Proxy({}, {
        get(_target, method: string) {
            return (path: string, ...callbacks: any[]) => {
                if (method === 'get') routes.set(path, callbacks.at(-1))
                return app
            }
        },
    })
    register(app)
    return routes
}

function request(accept = 'application/x-ndjson', query: Record<string, string> = {}) {
    return { headers: { accept }, query, body: {} }
}

function createTempLayout() {
    const root = mkdtempSync(join(tmpdir(), 'progressive-routes-'))
    const saveDir = join(root, 'save')
    const backupsDir = join(root, 'backups')
    mkdirSync(saveDir)
    mkdirSync(backupsDir)
    return { root, saveDir, backupsDir }
}

function makeBackupRouteCapture(backupsDir: string) {
    const snapshotConfig = {
        deleteSnapshotStateRows() {},
        DB_BACKUP_PREFIX: 'database/dbbackup-',
        createBackupAndRotate() {},
        getSnapshotLimits: () => ({}),
        SNAPSHOT_LIMIT_MIN_COUNT: 0,
        SNAPSHOT_LIMIT_MAX_COUNT: 10,
        SNAPSHOT_LIMIT_MIN_BYTES: 0,
        SNAPSHOT_LIMIT_MAX_BYTES: 1024,
        SNAPSHOT_LIMIT_DEFAULT_COUNT: 3,
        SNAPSHOT_LIMIT_DEFAULT_BYTES: 1024,
        SNAPSHOT_LIMIT_COUNT_KEY: 'test/count',
        SNAPSHOT_LIMIT_BYTES_KEY: 'test/bytes',
        trimSnapshotsToLimits() {},
    }
    const backupLocation = {
        backupState: { backupsDir },
        BACKUP_FILENAME_REGEX: /^risu-backup-\d+\.bin$/,
        DEFAULT_BACKUPS_DIR: backupsDir,
        BACKUP_PATH_CONFIG_KEY: 'test/backup-path',
    }
    return captureRoutes(app => installBackupRoutes(app, {
        snapshots: snapshotConfig,
        backupLocation,
        manualSnapshots: createManualSnapshotStore({
            sqliteDb, kvGet, kvList, kvSet, kvSetChunked, kvDel, kvSize, backupLocation, logger: { warn() {} },
        }),
        checkDownloadAuth: async () => true,
        normalizeLegacyDatabaseProjection() {},
        bookmarkStore: {},
        appDataStore: {},
        savePath: join(backupsDir, 'save'),
        inlayDir: join(backupsDir, 'inlay'),
        inlayMigrationMarker: 'test/inlay-migrated',
        prepareDatabaseExport() {},
        normalizeInlayExt() {},
        isSafeInlayId: () => true,
        decodeDataUri() {},
        ensureInlayDir() {},
        normalizeColdStorageStorageKey() {},
        normalizeColdStorageBackupBuffer() {},
        checkAuth: async () => true,
        listInlayFiles: async () => [],
        getInlaySidecarPath: () => undefined,
        requireSyncClientId: () => true,
        queueStorageOperation: async (operation: () => unknown) => operation(),
        broadcastDatabaseInvalidated() {},
        broadcastBookmarksInvalidated() {},
        syncTrashRetention() {},
    }))
}

describe('progressive stats and backup lists', () => {
    let layout: ReturnType<typeof createTempLayout>

    beforeEach(() => {
        layout = createTempLayout()
    })

    afterEach(() => {
        vi.restoreAllMocks()
        rmSync(layout.root, { recursive: true, force: true })
    })

    it('skips an automatic snapshot removed while the preceding row is streamed', async () => {
        const newest = 'database/dbbackup-9999999999992.bin'
        const older = 'database/dbbackup-9999999999991.bin'
        kvSet(newest, Buffer.from('new snapshot'))
        kvSet(older, Buffer.from('old snapshot'))
        try {
            const handler = makeBackupRouteCapture(layout.backupsDir).get('/api/database/snapshots')!
            const response = new CapturedResponse()
            response.onWrite = () => {
                if (response.records().some(record => record.type === 'update')) kvDel(older)
            }
            await handler(request(), response)
            const snapshots = response.records().filter(record => record.type === 'update')
                .flatMap(record => record.data.snapshots)
            expect(snapshots).toEqual([{
                key: newest, size: Buffer.byteLength('new snapshot'), timestamp: 999999999999200,
            }])
            expect(response.records().at(-1)).toEqual({ type: 'done' })
        } finally {
            kvDel(newest)
            kvDel(older)
        }
    })

    it('streams disk stats before the backup estimate and preserves the JSON response shape', async () => {
        vi.spyOn(fs, 'statfs').mockResolvedValue({ bsize: 4096, bavail: 1000, blocks: 2000 } as any)
        const estimate = deferred<void>()
        const routes = captureRoutes(app => installMaintenanceRoutes(app, {
            checkAuth: async () => true,
            ensureCanonicalStorage: async () => {},
            backupState: { backupsDir: layout.backupsDir },
            DEFAULT_BACKUPS_DIR: layout.backupsDir,
            sumInlayFsBytes: async () => {
                await estimate.promise
                return 17
            },
            appDataStore: {
                getState: () => ({ initialized: false, projectionEtag: 'synthetic-etag' }),
                estimateProjectionBytes: () => 23,
            },
            BACKUP_FILENAME_REGEX: /^risu-backup-\d+\.bin$/,
            requireSyncClientId: () => true,
            queueStorageOperation: async (operation: () => unknown) => operation(),
        }))
        const handler = routes.get('/api/database/stats')!
        const streamed = new CapturedResponse()
        const pending = handler(request('application/x-ndjson', { scope: 'backup' }), streamed)

        await expect.poll(() => streamed.records()).toHaveLength(1)
        const first = streamed.records()[0]
        expect(first.type).toBe('update')
        expect(first.data).toMatchObject({ files: expect.any(Object), disk: expect.any(Object), backupDisk: expect.any(Object) })
        expect(streamed.ended).toBe(false)

        estimate.resolve()
        await pending
        const updates = streamed.records().filter(record => record.type === 'update')
        expect(streamed.records().at(-1)).toEqual({ type: 'done' })
        expect(updates.at(-1).data).toMatchObject({ estimatedBackupSize: expect.any(Number), inlayFsBytes: 17 })

        const json = new CapturedResponse()
        await handler(request('', { scope: 'backup' }), json)
        expect(updates.at(-1).data).toEqual(json.jsonValue)
    })

    it('streams latest server backups per stat, skips a vanished file, and matches the JSON list', async () => {
        const newest = join(layout.backupsDir, 'risu-backup-300.bin')
        const middle = join(layout.backupsDir, 'risu-backup-200.bin')
        const vanished = join(layout.backupsDir, 'risu-backup-100.bin')
        writeFileSync(newest, Buffer.alloc(3))
        writeFileSync(middle, Buffer.alloc(5))
        writeFileSync(vanished, Buffer.alloc(7))

        const statGate = deferred<void>()
        const secondStat = deferred<void>()
        const originalStat = fs.stat.bind(fs)
        vi.spyOn(fs, 'stat').mockImplementation(async (target: any, options?: any) => {
            const filePath = String(target)
            if (filePath === middle) {
                secondStat.resolve()
                await statGate.promise
            }
            if (filePath === vanished) {
                unlinkSync(vanished)
                throw Object.assign(new Error('synthetic disappearing file'), { code: 'ENOENT' })
            }
            return originalStat(target, options)
        })

        const routes = makeBackupRouteCapture(layout.backupsDir)
        const handler = routes.get('/api/backup/server/list')!
        const streamed = new CapturedResponse()
        const pending = handler(request(), streamed)

        await secondStat.promise
        const firstUpdate = streamed.records().find(record => record.type === 'update')
        expect(firstUpdate.data.backups).toHaveLength(1)
        expect(firstUpdate.data.backups[0].filename).toBe('risu-backup-300.bin')
        expect(streamed.ended).toBe(false)

        statGate.resolve()
        await pending
        const updates = streamed.records().filter(record => record.type === 'update')
        expect(updates.flatMap(record => record.data.backups).map(entry => entry.filename)).toEqual([
            'risu-backup-300.bin',
            'risu-backup-200.bin',
        ])
        expect(streamed.records().at(-1)).toEqual({ type: 'done' })

        vi.mocked(fs.stat).mockRestore()
        const json = new CapturedResponse()
        await handler(request(''), json)
        expect({ backups: updates.flatMap(record => record.data.backups) }).toEqual(json.jsonValue)
    })
})
