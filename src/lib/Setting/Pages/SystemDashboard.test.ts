import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import { language } from 'src/lang'
import SystemDashboard from './SystemDashboard.svelte'

vi.mock('src/ts/globalApi.svelte', () => ({
    forageStorage: { createAuth: vi.fn().mockResolvedValue('fixture-auth') },
}))
vi.mock('src/ts/alert.svelte', () => ({
    alertConfirm: vi.fn().mockResolvedValue(false),
    alertMd: vi.fn(),
    notifyError: vi.fn(),
    notifySuccess: vi.fn(),
}))
vi.mock('src/ts/storage/nodeStorage', () => ({ getSyncClientId: () => 'fixture-client' }))
vi.mock('src/ts/stores.svelte', () => ({
    uiState: { settingsOpen: false },
    DBState: { db: { autoCleanAssets: false } },
}))
vi.mock('src/ts/storage/database.svelte', () => ({ getDatabase: () => ({ characters: [] }) }))
vi.mock('src/ts/storage/chatStorage', () => ({ fetchChatFromServer: vi.fn() }))
vi.mock('src/ts/storage/persistentKv', () => ({
    listPersistentKeys: vi.fn().mockResolvedValue([]),
    readPersistentJson: vi.fn(),
    removePersistentKey: vi.fn(),
}))
vi.mock('src/ts/process/memory/hypamemory', () => ({
    hypaVectorCache: new Map(),
    hypaVectorCachePrefix: 'cache/hypa-vector/',
}))
vi.mock('src/ts/characters', () => ({ changeChar: vi.fn(() => true) }))
vi.mock('src/ts/storage/orphanAssets', () => ({ purgeOrphanAssets: vi.fn() }))

const mounted: ReturnType<typeof mount>[] = []

afterEach(async () => {
    await Promise.all(mounted.splice(0).map(component => unmount(component as never)))
    document.body.replaceChildren()
    vi.unstubAllGlobals()
})

describe('SystemDashboard stats loading', () => {
    it('shows its shell while waiting, then renders asset and inlay rows together from the full stats response', async () => {
        let resolveBody!: (stats: unknown) => void
        const body = new Promise<unknown>(resolve => { resolveBody = resolve })
        const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => body })
        vi.stubGlobal('fetch', fetchMock)

        const target = document.createElement('div')
        document.body.appendChild(target)
        mounted.push(mount(SystemDashboard, { target }))
        await tick()
        expect(target.textContent).toContain(language.storageDiskUsage)
        expect(target.textContent).toContain(language.loading)
        expect(target.textContent).not.toContain(language.storageRowKvAssets)
        expect(target.textContent).not.toContain(language.storageRowKvInlay)

        resolveBody({
            files: { db: 4_000_000, wal: 0, shm: 0 },
            disk: { free: 12_000_000_000, total: 16_000_000_000 },
            backupDisk: { free: 12_000_000_000, total: 16_000_000_000, sameAsSaveDir: true },
            sqlite: { pageSize: 4096, pageCount: 1000, freelistCount: 0, reclaimable: 0, journalMode: 'wal', autoVacuum: 0 },
            chunks: { count: 0, bytes: 0, orphanBytes: 0, liveChunked: false },
            prefixes: {
                'database/database.bin': { totalSize: 0, count: 0 },
                'database/dbbackup-': { totalSize: 0, count: 0 },
                'assets/': { totalSize: 1_000_000, count: 1 },
                'inlay/': { totalSize: 0, count: 0 },
                'inlay_thumb/': { totalSize: 0, count: 0 },
                'inlay_meta/': { totalSize: 0, count: 0 },
                'inlay_info/': { totalSize: 0, count: 0 },
                'cache/hypa-vector/': { totalSize: 0, count: 0 },
                'cache/llm-translate/': { totalSize: 0, count: 0 },
            },
            kvRows: 1,
            kvTotalBytes: 1_000_000,
            inlayFsBytes: 2_000_000,
            backups: {
                kv: { count: 0, totalSize: 0, oldest: null, newest: null },
                file: { count: 0, totalSize: 0, oldest: null, newest: null },
            },
            orphan: { count: 0, totalSize: 0, available: true },
            etag: 'fixture-etag',
        })

        await vi.waitFor(() => {
            expect(target.textContent).toContain(language.storageRowKvAssets)
            expect(target.textContent).toContain(language.storageRowKvInlay)
        })
    })
})
