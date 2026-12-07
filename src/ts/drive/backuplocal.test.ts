// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
    alertConfirm: vi.fn(async (_message: string, _description?: string) => true),
    requestImmediateSave: vi.fn(async () => {}),
}))

vi.mock('../alert.svelte', () => ({
    alertConfirm: mocks.alertConfirm,
    alertWait: vi.fn(),
}))
vi.mock('../globalApi.svelte', () => ({
    forageStorage: { createAuth: async () => 'auth' },
    requestImmediateSave: mocks.requestImmediateSave,
}))
vi.mock('../storage/nodeStorage', () => ({ getSyncClientId: () => 'client' }))
vi.mock('../util', () => ({ selectFileByDom: vi.fn() }))

import { language } from 'src/lang'
import { confirmRestore } from './backuplocal'

const fetchMock = vi.fn()
beforeEach(() => {
    vi.clearAllMocks()
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
})

it('keeps the flushed current data as a manual snapshot before a restore', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{"ok":true}'))

    await expect(confirmRestore('backup.bin')).resolves.toBe(true)

    expect(mocks.requestImmediateSave.mock.invocationCallOrder[0])
        .toBeLessThan(fetchMock.mock.invocationCallOrder[0])
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/database/manual-snapshots')
    expect(JSON.parse(init.body)).toEqual({ note: language.preRestoreSnapshotNote('backup.bin') })
})

it('lets the user decide whether to restore without a snapshot', async () => {
    fetchMock.mockResolvedValue(new Response('{"error":"disk full"}', { status: 507 }))
    mocks.alertConfirm.mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockResolvedValueOnce(false)

    await expect(confirmRestore('backup.bin')).resolves.toBe(false)

    expect(mocks.alertConfirm).toHaveBeenLastCalledWith(language.preRestoreSnapshotFailed, expect.any(String))
})

it('restores an automatic snapshot without the save that could rotate it away', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{"ok":true}'))

    await expect(confirmRestore('snapshot', { flush: false })).resolves.toBe(true)

    expect(mocks.requestImmediateSave).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledOnce()
})
