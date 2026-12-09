import fs from 'node:fs/promises'
import { mkdtempSync, mkdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installMaintenanceRoutes } from './maintenance.js'
import { installBackupRoutes } from './backup.js'
import { kvSet, kvDel, kvGet, kvSize, kvList } from '../db.js'
import { createSnapshotService } from '../snapshots.js'
import { installBackupStateRoutes } from './backupState.js'
import { createBackupSettings } from '../backupSettings.js'
import { captureRoutes } from '../testSupport/captureRoutes'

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

    setHeader() { return this }

    flushHeaders() {
        return this
    }

    records() {
        return this.chunks.join('').split('\n').filter(Boolean).map(line => JSON.parse(line))
    }

}

function request(accept = 'application/x-ndjson', query: Record<string, string> = {}) {
    return { headers: { accept }, query }
}

function createTempLayout() {
    const root = mkdtempSync(join(tmpdir(), 'progressive-routes-'))
    const backupsDir = join(root, 'backups')
    mkdirSync(backupsDir)
    return { root, backupsDir }
}

function makeBackupRouteCapture(backupsDir: string) {
    const snapshots = createSnapshotService({ kvGet, kvList, kvSize })
    return captureRoutes(app => {
        installBackupStateRoutes(app, { snapshots })
        installBackupRoutes(app, {
            snapshots,
            backupLocation: { backupState: { backupsDir }, BACKUP_FILENAME_REGEX: /^risu-backup-\d+\.bin$/ },
            checkAuth: async () => true,
        })
    })
}

it('reads backup policy even when snapshot usage is unavailable', () => {
    const backupSettings = createBackupSettings({
        kvGet: () => undefined,
        snapshots: { limitSettings() { throw new Error('Snapshot usage unavailable') } },
        backupLocation: { backupState: { backupsDir: '' }, DEFAULT_BACKUPS_DIR: '' },
    })
    const route = captureRoutes(app => installBackupStateRoutes(app, { backupSettings }))
    const response = new CapturedResponse()

    route('GET', '/api/backup/settings')(request('application/json', { scope: 'policy' }), response)

    expect(response.jsonValue).toEqual({
        bootReminder: false,
        schedule: { enabled: false, serverDays: 0, snapshotDays: 0 },
    })
})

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
            const handler = makeBackupRouteCapture(layout.backupsDir)('GET', '/api/backup/snapshots')
            const response = new CapturedResponse()
            response.onWrite = () => {
                if (response.records().some(record => record.type === 'update')) kvDel(older)
            }
            await handler(request(), response)
            const snapshots = response.records().filter(record => record.type === 'update')
                .flatMap(record => record.data.snapshots)
            expect(snapshots).toEqual([{
                kind: 'automatic', id: newest.slice('database/'.length), note: '', size: Buffer.byteLength('new snapshot'), timestamp: 999999999999200,
            }])
            expect(response.records().at(-1)).toEqual({ type: 'done' })
        } finally {
            kvDel(newest)
            kvDel(older)
        }
    })

    it('lists both snapshot kinds in time order with the same IDs and filters without changing the response shape', async () => {
        const keys = ['database/dbbackup-42.bin', 'database/manual-dbbackup-43.bin', 'database/manual-dbbackup-42.bin']
        keys.forEach(key => kvSet(key, Buffer.from('snapshot')))
        kvSet('manual-snapshot-note/dbbackup-43.bin', Buffer.from('preserved'))
        try {
            const handler = makeBackupRouteCapture(layout.backupsDir)('GET', '/api/backup/snapshots')
            const json = new CapturedResponse()
            await handler(request(''), json)
            const expected = [
                { kind: 'manual', id: 'dbbackup-43.bin', timestamp: 4300, size: 8, note: 'preserved' },
                { kind: 'automatic', id: 'dbbackup-42.bin', timestamp: 4200, size: 8, note: '' },
                { kind: 'manual', id: 'dbbackup-42.bin', timestamp: 4200, size: 8, note: '' },
            ]
            const snapshots = (json.jsonValue as { snapshots: typeof expected }).snapshots
            expect(snapshots).toHaveLength(expected.length)
            expect(snapshots).toEqual(expect.arrayContaining(expected))
            expect(snapshots.map(snapshot => snapshot.timestamp)).toEqual(expected.map(snapshot => snapshot.timestamp))
            const streamed = new CapturedResponse()
            await handler(request(), streamed)
            expect({ snapshots: streamed.records().filter(record => record.type === 'update').flatMap(record => record.data.snapshots) }).toEqual(json.jsonValue)
            const filtered = new CapturedResponse()
            await handler(request('', { kind: 'manual' }), filtered)
            expect(filtered.jsonValue).toEqual({ snapshots: expected.filter(snapshot => snapshot.kind === 'manual') })
            await expect(handler(request('', { kind: 'invalid' }), new CapturedResponse())).rejects.toMatchObject({ statusCode: 400 })
        } finally {
            for (const key of [...keys, 'manual-snapshot-note/dbbackup-43.bin']) kvDel(key)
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
        const handler = routes('GET', '/api/database/stats')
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
        const handler = routes('GET', '/api/backup/server')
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
