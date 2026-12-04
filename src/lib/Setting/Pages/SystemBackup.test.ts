// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import { forageStorage } from 'src/ts/globalApi.svelte'
import { language } from 'src/lang'
import { lastBackupSettings } from 'src/ts/drive/backupSettings'
import SystemBackup from './SystemBackup.svelte'

vi.mock('src/ts/globalApi.svelte', () => ({
    forageStorage: {
        createAuth: vi.fn().mockResolvedValue('test-auth'),
        listServerBackups: vi.fn().mockResolvedValue(undefined),
        saveServerBackup: vi.fn(),
        restoreServerBackup: vi.fn(),
        restoreMissingServerBackupAssets: vi.fn(),
        downloadServerBackup: vi.fn(),
        deleteServerBackup: vi.fn(),
    },
}))
vi.mock('src/ts/storage/nodeStorage', () => ({ getSyncClientId: () => 'test-client' }))
vi.mock('src/ts/alert.svelte', () => ({
    alertConfirm: vi.fn(),
    alertConfirmMulti: vi.fn(),
    alertError: vi.fn(),
    alertWait: vi.fn(),
    alertProgress: vi.fn(),
    notifyError: vi.fn(),
    notifySuccess: vi.fn(),
}))
vi.mock('src/ts/drive/backuplocal', () => ({
    LoadLocalBackup: vi.fn(),
    SaveLocalBackup: vi.fn(),
    SaveLocalBackupForUpstream: vi.fn(),
    SaveManualSnapshot: vi.fn(),
    SavePartialLocalBackup: vi.fn(),
    SaveSettingsOnlyBackup: vi.fn(),
    SaveServerBackup: vi.fn(),
    finishBackupRestore: vi.fn(),
}))
vi.mock('src/ts/drive/backupNotes', () => ({
    promoteAutomaticSnapshot: vi.fn(),
    updateBackupNote: vi.fn(),
}))
vi.mock('src/ts/storage/exportAsDataset', () => ({ exportAsDataset: vi.fn() }))

function deferred<T>() {
    let resolve!: (value: T) => void
    const promise = new Promise<T>(done => { resolve = done })
    return { promise, resolve }
}

function settingSwitch(target: HTMLElement, id: string): HTMLButtonElement {
    return target.querySelector(`[data-setting-id="${id}"] [role="switch"]`) as HTMLButtonElement
}

const mounted: ReturnType<typeof mount>[] = []
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
    vi.mocked(forageStorage.createAuth).mockReset().mockResolvedValue('test-auth')
    vi.mocked(forageStorage.listServerBackups).mockReset().mockResolvedValue(undefined)
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    for (const key of Object.keys(lastBackupSettings)) delete lastBackupSettings[key as keyof typeof lastBackupSettings]
})

afterEach(async () => {
    await Promise.all(mounted.splice(0).map(component => unmount(component as never)))
    document.body.replaceChildren()
    vi.unstubAllGlobals()
})

function ndjson(data: unknown) {
    return new Response(`${JSON.stringify({ type: 'update', data })}\n${JSON.stringify({ type: 'done' })}\n`)
}

describe('SystemBackup initial settings', () => {
    it('renders settings as they arrive and keeps the snapshot summary pending until its data loads', async () => {
        const pathResponse = deferred<Response>()
        const reminderResponse = deferred<Response>()
        const scheduleResponse = deferred<Response>()
        const snapshotsResponse = deferred<Response>()
        const limitsResponse = deferred<Response>()
        const limits = {
            maxCount: 50, maxBytes: 500 * 1024 * 1024,
            currentCount: 1, currentBytes: 84 * 1024 * 1024, logicalBytes: 5511 * 1024 * 1024,
            bounds: { minCount: 1, maxCount: 100, minBytes: 1, maxBytes: 1000 * 1024 * 1024 },
            defaults: { count: 20, bytes: 500 * 1024 * 1024 },
        }
        fetchMock.mockImplementation((input: RequestInfo | URL) => {
            const url = String(input)
            if (url === '/api/backup/server/path') return pathResponse.promise
            if (url === '/api/backup/boot-reminder') return reminderResponse.promise
            if (url === '/api/backup/schedule') return scheduleResponse.promise
            if (url === '/api/db/snapshots') return snapshotsResponse.promise
            if (url === '/api/db/manual-snapshots') return Promise.resolve(ndjson({ snapshots: [] }))
            if (url === '/api/db/snapshots/limits') return limitsResponse.promise
            if (url === '/api/db/stats?scope=backup') return Promise.resolve(ndjson({
                backupDisk: { free: 1000, total: 2000 }, estimatedBackupSize: 100,
            }))
            throw new Error(`Unexpected request: ${url}`)
        })

        const target = document.createElement('div')
        document.body.appendChild(target)
        mounted.push(mount(SystemBackup, { target }))

        expect(target.textContent).toContain(language.backupCreateSection)
        scheduleResponse.resolve(Response.json({ enabled: true, serverDays: 7, snapshotDays: 3 }))
        reminderResponse.resolve(Response.json({ enabled: false }))
        await vi.waitFor(() => expect(settingSwitch(target, 'backup.schedule.enabled').getAttribute('aria-checked')).toBe('true'))

        pathResponse.resolve(Response.json({ path: '/synthetic/backups', default: '/synthetic/default', isDefault: false }))
        await vi.waitFor(() => expect(target.textContent).toContain('/synthetic/backups'))

        const limitsButton = Array.from(target.querySelectorAll('button')).find(button =>
            button.textContent?.includes(language.backupSnapshotLimitsChange),
        )!
        const summary = limitsButton.closest('[role="status"]')!
        expect(summary.getAttribute('aria-busy')).toBe('true')
        expect(target.textContent).not.toContain(language.backupSnapshotEmpty)

        limitsResponse.resolve(Response.json(limits))
        await vi.waitFor(() => expect(limitsButton.disabled).toBe(false))
        expect(summary.textContent).toContain(language.serverBackupLoading)

        snapshotsResponse.resolve(ndjson({ snapshots: [{ key: 'synthetic-snapshot', size: 1024, timestamp: 1_800_000_000_000 }] }))
        await vi.waitFor(() => expect(summary.getAttribute('aria-busy')).toBe('false'))
        expect(summary.textContent).toContain(language.backupSnapshotLimits(limits.maxCount, limits.maxBytes))
        expect(target.querySelector(`[aria-label="${language.backupSnapshotRestore}"]`)).not.toBeNull()
    })

    it('shows remembered settings on first paint', async () => {
        lastBackupSettings.bootReminder = true
        lastBackupSettings.schedule = { enabled: true, serverDays: 7, snapshotDays: 3 }
        lastBackupSettings.path = { path: '/remembered/backups', default: '/synthetic/default', isDefault: false }
        fetchMock.mockReturnValue(new Promise(() => {}))

        const target = document.createElement('div')
        document.body.appendChild(target)
        mounted.push(mount(SystemBackup, { target }))
        await tick()

        expect(settingSwitch(target, 'backup.boot.reminder').getAttribute('aria-checked')).toBe('true')
        expect(settingSwitch(target, 'backup.schedule.enabled').getAttribute('aria-checked')).toBe('true')
        expect(target.textContent).toContain('/remembered/backups')
    })
})
