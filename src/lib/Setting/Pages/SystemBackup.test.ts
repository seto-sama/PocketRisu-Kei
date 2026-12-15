// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import { forageStorage } from 'src/ts/globalApi.svelte'
import { language } from 'src/lang'
import { lastBackupSettings } from 'src/ts/drive/backupSettings'
import SystemBackup from './SystemBackup.svelte'

vi.mock('src/ts/globalApi.svelte', () => ({
    forageStorage: {
        realStorage: { authFetch: (input: RequestInfo | URL, init: RequestInit) => fetch(input, init) },
        listServerBackups: vi.fn().mockResolvedValue(undefined),
        saveServerBackup: vi.fn(),
        restoreServerBackup: vi.fn(),
        restoreMissingServerBackupAssets: vi.fn(),
        downloadServerBackup: vi.fn(),
        deleteServerBackup: vi.fn(),
    },
}))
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
    confirmRestore: vi.fn(),
}))
vi.mock('src/ts/storage/exportAsDataset', () => ({ exportAsDataset: vi.fn() }))

function deferred<T>() {
    let resolve!: (value: T) => void
    const promise = new Promise<T>(done => {
        resolve = done
    })
    return { promise, resolve }
}

function settingSwitch(target: HTMLElement, id: string): HTMLButtonElement {
    return target.querySelector(`[data-setting-id="${id}"] [role="switch"]`) as HTMLButtonElement
}

const mounted: ReturnType<typeof mount>[] = []
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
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
    it('enables loaded settings and keeps the snapshot summary pending until its data loads', async () => {
        const settingsResponse = deferred<Response>()
        const snapshotsResponse = deferred<Response>()
        const limits = {
            maxCount: 50,
            maxBytes: 500 * 1024 * 1024,
            currentCount: 1,
            currentBytes: 84 * 1024 * 1024,
            logicalBytes: 5511 * 1024 * 1024,
            bounds: { minCount: 1, maxCount: 100, minBytes: 1, maxBytes: 1000 * 1024 * 1024 },
            defaults: { count: 20, bytes: 500 * 1024 * 1024 },
        }
        fetchMock.mockImplementation((input: RequestInfo | URL) => {
            const url = String(input)
            if (url === '/api/backup/settings') return settingsResponse.promise
            if (url === '/api/backup/snapshots') return snapshotsResponse.promise
            if (url === '/api/database/stats?scope=backup')
                return Promise.resolve(
                    ndjson({
                        backupDisk: { free: 1000, total: 2000 },
                        estimatedBackupSize: 100,
                    }),
                )
            throw new Error(`Unexpected request: ${url}`)
        })

        const target = document.createElement('div')
        document.body.appendChild(target)
        mounted.push(mount(SystemBackup, { target }))

        expect(target.textContent).toContain(language.backupCreateSection)
        expect(settingSwitch(target, 'backup.schedule.enabled').disabled).toBe(true)
        settingsResponse.resolve(
            Response.json({
                bootReminder: false,
                schedule: { enabled: true, serverDays: 7, snapshotDays: 3 },
                directory: { path: '/synthetic/backups', default: '/synthetic/default', isDefault: false },
                snapshots: limits,
            }),
        )
        await expect
            .poll(() => settingSwitch(target, 'backup.schedule.enabled').getAttribute('aria-checked'))
            .toBe('true')
        expect(target.textContent).toContain('/synthetic/backups')

        const limitsButton = Array.from(target.querySelectorAll('button')).find(button =>
            button.textContent?.includes(language.backupSnapshotLimitsChange),
        )!
        const summary = limitsButton.closest('[role="status"]')!
        expect(summary.getAttribute('aria-busy')).toBe('true')
        expect(target.textContent).not.toContain(language.backupSnapshotEmpty)

        expect(limitsButton.disabled).toBe(false)

        snapshotsResponse.resolve(
            ndjson({
                snapshots: [
                    { kind: 'automatic', id: 'dbbackup-1.bin', note: '', size: 1024, timestamp: 1_800_000_000_000 },
                    {
                        kind: 'manual',
                        id: 'dbbackup-1.bin',
                        note: 'preserved snapshot',
                        size: 1024,
                        timestamp: 1_800_000_000_000,
                    },
                ],
            }),
        )
        await expect.poll(() => summary.getAttribute('aria-busy')).toBe('false')
        expect(target.querySelectorAll(`[aria-label="${language.backupSnapshotRestore}"]`)).toHaveLength(2)
        expect(target.textContent).toContain('preserved snapshot')
    })

    it('shows remembered settings on first paint', async () => {
        lastBackupSettings.bootReminder = true
        lastBackupSettings.schedule = { enabled: true, serverDays: 7, snapshotDays: 3 }
        lastBackupSettings.directory = { path: '/remembered/backups', default: '/synthetic/default', isDefault: false }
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
