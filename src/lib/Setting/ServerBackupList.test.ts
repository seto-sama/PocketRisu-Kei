// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import { language } from 'src/lang'
import { forageStorage } from 'src/ts/globalApi.svelte'
import type { ServerBackupEntry } from 'src/ts/storage/nodeStorage'
import ServerBackupList from './ServerBackupList.svelte'

vi.mock('src/ts/globalApi.svelte', () => ({
    forageStorage: {
        listServerBackups: vi.fn(),
        downloadServerBackup: vi.fn().mockResolvedValue(undefined),
        restoreServerBackup: vi.fn(),
        restoreMissingServerBackupAssets: vi.fn(),
        deleteServerBackup: vi.fn(),
    },
}))
vi.mock('src/ts/alert.svelte', () => ({
    alertConfirm: vi.fn(),
    alertConfirmMulti: vi.fn(),
    alertError: vi.fn(),
    alertWait: vi.fn(),
    alertProgress: vi.fn(),
    notifySuccess: vi.fn(),
    notifyError: vi.fn(),
}))
vi.mock('src/ts/drive/backupSettings', () => ({ updateServerBackupNote: vi.fn() }))
vi.mock('src/ts/drive/backuplocal', () => ({ confirmRestore: vi.fn(), finishBackupRestore: vi.fn() }))

const mounted: ReturnType<typeof mount>[] = []

afterEach(async () => {
    await Promise.all(mounted.splice(0).map(component => unmount(component as never)))
    document.body.replaceChildren()
    vi.mocked(forageStorage.listServerBackups).mockReset()
})

describe('ServerBackupList progressive loading', () => {
    it('shows streamed backups with usable actions while the summary is still loading', async () => {
        const entry: ServerBackupEntry = {
            filename: 'backup-1.bin',
            size: 1024,
            createdAt: 1_800_000_000_000,
            note: 'streamed backup',
        }
        let emitEntry!: (backup: ServerBackupEntry) => void
        let resolveListing!: () => void
        vi.mocked(forageStorage.listServerBackups).mockImplementation(onEntry => {
            emitEntry = onEntry!
            return new Promise(resolve => {
                resolveListing = resolve
            })
        })

        const target = document.createElement('div')
        document.body.appendChild(target)
        mounted.push(mount(ServerBackupList, { target }))
        await tick()

        const summary = target.querySelector('[role="status"]')
        expect(summary?.getAttribute('aria-busy')).toBe('true')
        emitEntry(entry)
        await tick()

        expect(target.textContent).toContain(entry.note)
        expect(summary?.getAttribute('aria-busy')).toBe('true')
        expect(target.textContent).not.toContain(language.serverBackupEmpty)
        const download = target.querySelector(`[aria-label="${language.serverBackupDownload}"]`) as HTMLButtonElement
        download.click()
        await expect.poll(() => vi.mocked(forageStorage.downloadServerBackup).mock.calls).toEqual([[entry.filename]])
        expect(target.querySelector(`[aria-label="${language.serverBackupRestore}"]`)).not.toBeNull()

        resolveListing()
        await expect.poll(() => summary?.getAttribute('aria-busy')).toBe('false')
    })
})
