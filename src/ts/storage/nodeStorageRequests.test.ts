// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { encode, decode } from 'msgpackr/index-no-eval'

vi.mock('../alert.svelte', () => ({ alertInput: vi.fn(), alertPassword: vi.fn() }))
vi.mock('./database.svelte', () => ({ normalizeChat: (value: unknown) => value }))

import { ConflictError, NodeStorage } from './nodeStorage'
import { encodeAssetBatch } from './assetTransport'
import { createDelta } from '../../../shared/guardedDelta.mjs'
import { createEntityDelta, databaseToEntities } from '../../../shared/entities.mjs'

const bytes = new Uint8Array([1, 2, 3])
const settingsTarget = { kind: 'settings' }
const entityPatch = {
    operations: [
        {
            target: settingsTarget,
            changes: createEntityDelta({ language: 'en' }, { language: 'ko' }, settingsTarget),
        },
    ],
}
const patch = { changes: createDelta({ note: 'before' }, { note: 'after' }) }
let storage: NodeStorage
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
    storage = new NodeStorage()
    vi.spyOn(storage, 'createAuth').mockResolvedValue('auth-token')
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

it('uses resource URLs for stored asset reads, writes and deletion with auth and sync identity', async () => {
    const key = 'assets/한글 &.png'
    const path = `/api/assets/${Buffer.from(key).toString('hex')}`
    fetchMock.mockResolvedValueOnce(Response.json({ success: true }))
    await storage.setItem(key, bytes)
    expect(fetchMock.mock.calls[0][1].body).toEqual(bytes)
    fetchMock.mockResolvedValueOnce(new Response(bytes))
    expect(await storage.getItem(key)).toEqual(bytes)
    fetchMock.mockResolvedValueOnce(Response.json({ success: true }))
    await storage.removeItem(key)
    expect(fetchMock.mock.calls.map(([url, request]) => [url, request.method ?? 'GET'])).toEqual([
        [path + '/data', 'PUT'],
        [path + '/data', 'GET'],
        [path, 'DELETE'],
    ])
    for (const [, request] of fetchMock.mock.calls) {
        const headers = new Headers(request.headers)
        expect(headers.get('risu-auth')).toBe('auth-token')
        expect(headers.get('x-sync-client-id')).toBeTruthy()
        expect(headers.has('file-path')).toBe(false)
    }
})

it('encodes list filters as URL queries including Unicode search and preserves an empty total', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ content: [], total: 0, matched: 0, bytes: 0 }))
    expect(
        await storage.keyPage('자료/', {
            order: 'updated-desc',
            limit: 10,
            offset: 2,
            withBytes: true,
            search: { query: '한글 &', field: 'name', caseSensitive: true },
        }),
    ).toEqual({ keys: [], total: 0, matched: 0, bytes: 0 })
    const url = new URL(fetchMock.mock.calls[0][0], 'https://example.test')
    expect(url.pathname).toBe('/api/assets')
    expect(Object.fromEntries(url.searchParams)).toEqual({
        prefix: '자료/',
        order: 'updated-desc',
        limit: '10',
        offset: '2',
        withBytes: '1',
        q: '한글 &',
        field: 'name',
        caseSensitive: '1',
    })
})

it('keeps per-entry byte sizes in the same order as the listed keys', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ content: ['b', 'a'], total: 2, bytes: 14, sizes: [9, 5] }))
    expect(await storage.keyPage('cache/', { withBytes: true })).toEqual({
        keys: ['b', 'a'],
        total: 2,
        bytes: 14,
        sizes: [9, 5],
    })
})

it('prepares a session cookie for browser downloads', async () => {
    const downloads: { url: string; name: string }[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
        downloads.push({ url: this.getAttribute('href')!, name: this.download })
    })
    fetchMock.mockResolvedValue(new Response('{}'))
    await storage.downloadServerBackup('risu-backup-1.bin')
    await storage.downloadAsset('inlay/image', '한글.png')
    await storage.downloadDriveFile('자료/한글 &.bin')
    expect(downloads).toEqual([
        { url: '/api/backup/server/risu-backup-1.bin', name: '' },
        {
            url: `/api/assets/${Buffer.from('inlay/image').toString('hex')}?download=1&filename=${encodeURIComponent('한글.png')}`,
            name: '',
        },
        { url: `/api/drive/download?${new URLSearchParams({ path: '자료/한글 &.bin' })}`, name: '' },
    ])
    expect(fetchMock).toHaveBeenCalledTimes(downloads.length)
    for (const [url, request] of fetchMock.mock.calls) {
        expect(url).toBe('/api/auth/session')
        expect(request.method).toBe('POST')
        const authHeaders = new Headers(request.headers)
        expect(authHeaders.get('risu-auth')).toBe('auth-token')
        expect(authHeaders.has('x-sync-client-id')).toBe(false)
        expect(authHeaders.has('x-session-id')).toBe(false)
    }
})

it('does not start a download when session refresh fails', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    fetchMock.mockResolvedValue(new Response('{"code":"AUTH_REQUIRED"}', { status: 401 }))
    await expect(storage.downloadServerBackup('risu-backup-1.bin')).rejects.toMatchObject({ status: 401 })
    expect(click).not.toHaveBeenCalled()
})

it('does not start a download when backup preparation fails', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    fetchMock.mockResolvedValueOnce(new Response('{"code":"DATABASE_LOCKED"}', { status: 503 }))
    await expect(storage.downloadBackupExport()).rejects.toMatchObject({ status: 503, code: 'DATABASE_LOCKED' })
    expect(click).not.toHaveBeenCalled()
})

it('receives compression progress before downloading', async () => {
    let downloadedUrl = ''
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
        downloadedUrl = this.getAttribute('href')!
    })
    let controller!: ReadableStreamDefaultController<Uint8Array>
    fetchMock
        .mockResolvedValueOnce(
            new Response(
                new ReadableStream<Uint8Array>({
                    start(value) {
                        controller = value
                    },
                }),
            ),
        )
        .mockResolvedValueOnce(new Response('{}'))
    const progress = vi.fn()
    let finished = false
    const downloading = storage.downloadBackupExport({ mode: 'settings', moduleAssets: false }, progress).then(() => {
        finished = true
    })
    await expect.poll(() => fetchMock).toHaveBeenCalledOnce()
    expect(fetchMock.mock.calls[0][0]).toBe('/api/backup/export/prepare?mode=settings&moduleAssets=0')
    expect(fetchMock.mock.calls[0][1].method).toBe('POST')
    expect(new Headers(fetchMock.mock.calls[0][1].headers).get('accept')).toBe('application/x-ndjson')
    expect(new Headers(fetchMock.mock.calls[0][1].headers).get('risu-auth')).toBe('auth-token')
    expect(click).not.toHaveBeenCalled()
    expect(finished).toBe(false)

    const event = { stage: 'compressing', bytes: 10, totalBytes: 20, backupBytes: 105, label: '압축' }
    controller.enqueue(new TextEncoder().encode(JSON.stringify({ type: 'progress', ...event }) + '\n'))
    await expect.poll(() => progress).toHaveBeenCalledWith(expect.objectContaining(event))
    expect(click).not.toHaveBeenCalled()
    controller.enqueue(
        new TextEncoder().encode(JSON.stringify({ type: 'done', url: '/api/backup/export?prepared=ready' })),
    )
    controller.close()
    await downloading
    expect(click).toHaveBeenCalledOnce()
    expect(downloadedUrl).toBe('/api/backup/export?prepared=ready')
    expect(finished).toBe(true)
})

it.each([[{ type: 'progress', stage: 'saving' }], [{ type: 'error', code: 'BACKUP_NOT_FOUND', message: 'missing' }]])(
    'does not download an incomplete or failed preparation stream: %j',
    async event => {
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
        fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(event) + '\n'))
        await expect(storage.downloadBackupExport()).rejects.toThrow()
        expect(click).not.toHaveBeenCalled()
    },
)

it('transfers file formats with authentication and preserves binary values', async () => {
    const value = { name: '한글', bytes }
    fetchMock.mockResolvedValueOnce(new Response(bytes))
    expect(await storage.encodeFile('preset', value)).toEqual(bytes)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/file-formats/preset/encode')
    const sent = decode(fetchMock.mock.calls[0][1].body)
    expect(sent.name).toBe(value.name)
    expect(new Uint8Array(sent.bytes)).toEqual(bytes)
    expect(new Headers(fetchMock.mock.calls[0][1].headers).get('risu-auth')).toBe('auth-token')

    fetchMock.mockResolvedValueOnce(new Response(encode(value)))
    const received = await storage.decodeFile('preset', bytes)
    expect(received).toMatchObject({ name: value.name, bytes: expect.any(Uint8Array) })
    expect(new Uint8Array((received as typeof value).bytes)).toEqual(bytes)
    expect(fetchMock.mock.calls[1][0]).toBe('/api/file-formats/preset/decode')

    fetchMock.mockResolvedValueOnce(new Response('{"code":"AUTH_REQUIRED"}', { status: 401 }))
    await expect(storage.decodeFile('save', bytes)).rejects.toMatchObject({ status: 401, code: 'AUTH_REQUIRED' })
})

it('reads drive imports as authenticated files without starting a browser download', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click')
    fetchMock.mockResolvedValueOnce(new Response(bytes))
    const file = await storage.readDriveFile('자료/한글 &.risum')
    expect(file.name).toBe('한글 &.risum')
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes)
    expect(fetchMock.mock.calls[0][0]).toBe(`/api/drive/download?${new URLSearchParams({ path: '자료/한글 &.risum' })}`)
    expect(new Headers(fetchMock.mock.calls[0][1].headers).get('risu-auth')).toBe('auth-token')
    expect(click).not.toHaveBeenCalled()

    fetchMock.mockResolvedValueOnce(new Response('{"code":"AUTH_REQUIRED"}', { status: 401 }))
    await expect(storage.readDriveFile('private.risup')).rejects.toMatchObject({ status: 401, code: 'AUTH_REQUIRED' })
})

it('carries folder merge comparisons, choices, and completed moves through the drive API', async () => {
    const entry = { path: 'target/a.txt', name: 'a.txt', type: 'file', size: 12, createdAt: 1, modifiedAt: 2 }
    const plan = {
        revision: 'revision',
        conflicts: [{ path: entry.path, existing: entry, incoming: { ...entry, path: 'source/a.txt' } }],
    }
    fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ code: 'DRIVE_MERGE_CONFLICT', details: plan }), { status: 409 }),
    )
    await expect(storage.renameDriveEntry('source', 'target', 'overwrite')).rejects.toMatchObject({
        code: 'DRIVE_MERGE_CONFLICT',
        details: plan,
    })

    const merge = { revision: plan.revision, choices: { [entry.path]: 'both' as const } }
    const result = { entry, moves: [{ from: 'source/a.txt', to: 'target/a (1).txt' }] }
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(result)))
    expect(await storage.renameDriveEntry('source', 'target', 'overwrite', merge, '')).toEqual(result)
    const [url, request] = fetchMock.mock.calls[1]
    expect(url).toBe('/api/drive/rename')
    expect(request.method).toBe('PATCH')
    expect(JSON.parse(request.body)).toEqual({
        path: 'source',
        name: 'target',
        conflict: 'overwrite',
        merge,
        destination: '',
    })

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ entry })))
    expect(await storage.copyDriveEntry('source', 'target', 'overwrite', merge, '')).toEqual(entry)
    const [copyUrl, copyRequest] = fetchMock.mock.calls[2]
    expect(copyUrl).toBe('/api/drive/copy')
    expect(copyRequest.method).toBe('POST')
    expect(JSON.parse(copyRequest.body)).toEqual({
        path: 'source',
        name: 'target',
        conflict: 'overwrite',
        merge,
        destination: '',
    })
})

it('streams server backup entries as they arrive', async () => {
    let controller!: ReadableStreamDefaultController<Uint8Array>
    fetchMock.mockResolvedValueOnce(
        new Response(
            new ReadableStream<Uint8Array>({
                start(value) {
                    controller = value
                },
            }),
        ),
    )
    const first = { filename: 'first.bin', size: 10, createdAt: 1 }
    const second = { filename: 'second.bin', size: 20, createdAt: 2 }
    const entries: unknown[] = []
    let finished = false
    const listing = storage
        .listServerBackups(entry => entries.push(entry))
        .then(() => {
            finished = true
        })

    const encoder = new TextEncoder()
    controller.enqueue(encoder.encode(`${JSON.stringify({ type: 'update', data: { backups: [first] } })}\n`))
    await expect.poll(() => entries).toEqual([first])
    expect(fetchMock.mock.calls[0][0]).toBe('/api/backup/server')
    expect(new Headers(fetchMock.mock.calls[0][1].headers).get('accept')).toBe('application/x-ndjson')
    expect(finished).toBe(false)

    controller.enqueue(encoder.encode(`${JSON.stringify({ type: 'update', data: { backups: [second] } })}\n`))
    controller.enqueue(encoder.encode(`${JSON.stringify({ type: 'done' })}\n`))
    controller.close()

    await listing
    expect(entries).toEqual([first, second])
})

describe('storage request integration', () => {
    it('sends native entity operations for database edits and guarded deltas for chat saves', async () => {
        fetchMock.mockResolvedValueOnce(Response.json({ etag: 'db', revision: 5 }))
        await expect(storage.patchEntities(entityPatch)).resolves.toEqual({ success: true, etag: 'db', revision: 5 })
        expect(storage._lastDbEtag).toBe('db')
        expect(storage._lastDbRevision).toBe(5)
        expect(fetchMock.mock.calls[0][0]).toBe('/api/cosmos/batch')
        fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ success: true, etag: 'chat' })))
        expect(await storage.patchChatContent('character', 'stable-chat', patch)).toEqual({ etag: 'chat' })
        for (const [index, [, request]] of fetchMock.mock.calls.entries()) {
            expect(request.method).toBe('PATCH')
            expect(index === 0 ? decode(request.body) : JSON.parse(request.body)).toEqual(
                index === 0 ? entityPatch : patch,
            )
            expect(new Headers(request.headers).get('content-type')).toBe(
                index === 0 ? 'application/octet-stream' : 'application/json',
            )
        }
        expect(fetchMock.mock.calls[1][0]).toBe('/api/chat-content/character/stable-chat')
    })

    it('pairs each fetched body with its own ETag when body reads complete out of order', async () => {
        let release!: (body: ArrayBuffer) => void
        const oldResponse = new Response(null, { headers: { 'x-chat-etag': 'old-etag' } })
        vi.spyOn(oldResponse, 'arrayBuffer').mockImplementation(
            () =>
                new Promise(resolve => {
                    release = resolve
                }),
        )
        fetchMock
            .mockResolvedValueOnce(oldResponse)
            .mockResolvedValueOnce(
                new Response(encode({ id: 'chat', note: 'new' }), { headers: { 'x-chat-etag': 'new-etag' } }),
            )
        const old = storage.fetchChatState('c', 'chat')
        await expect.poll(() => release).toBeDefined()
        expect(await storage.fetchChatState('c', 'chat')).toMatchObject({
            chat: { note: 'new' },
            baseline: { note: 'new' },
            etag: 'new-etag',
        })
        release(Uint8Array.from(encode({ id: 'chat', note: 'old' })).buffer)
        expect(await old).toMatchObject({ chat: { note: 'old' }, baseline: { note: 'old' }, etag: 'old-etag' })
    })

    it('reconstructs incremental chat reads from the canonical delta and reuses its cursor', async () => {
        const cursorHeaders = (revision: number, delta = false) => ({
            'x-chat-sync-revision': String(revision),
            'x-chat-sync-epoch': 'server-session',
            'x-chat-etag': `etag-${revision}`,
            ...(delta ? { 'x-chat-delta': '1' } : {}),
        })
        const message = (chatId: string, data = chatId) => ({ chatId, role: 'user', data })
        const original = {
            id: 'chat',
            name: 'original',
            note: 'before',
            message: [message('a'), message('b'), message('c')],
        }
        fetchMock
            .mockResolvedValueOnce(new Response(encode(original), { headers: cursorHeaders(1) }))
            .mockResolvedValueOnce(
                new Response(
                    encode({
                        chat: { id: 'chat', name: 'renamed', note: 'before' },
                        messages: [message('c', 'edited'), message('d')],
                        messageIds: ['d', 'c', 'a'],
                    }),
                    { headers: cursorHeaders(3, true) },
                ),
            )
            .mockResolvedValueOnce(
                new Response(
                    encode({
                        chat: { id: 'chat', name: 'renamed', note: 'before' },
                        messages: [],
                    }),
                    { headers: cursorHeaders(3, true) },
                ),
            )

        const first = await storage.fetchChatState('character', 'chat')
        first!.chat.message[0].data = 'local edit'
        const updated = await storage.fetchChatState('character', 'chat', { chat: first!.baseline, sync: first!.sync })
        expect(first!.baseline).toEqual(original)
        expect(updated).toMatchObject({
            baseline: {
                id: 'chat',
                name: 'renamed',
                note: 'before',
                message: [message('d'), message('c', 'edited'), message('a')],
            },
            sync: { revision: 3, epoch: 'server-session' },
            etag: 'etag-3',
        })
        const request = fetchMock.mock.calls[1][1] as RequestInit
        expect(new Headers(request.headers).get('x-chat-base-revision')).toBe('1')
        expect(new Headers(request.headers).get('x-chat-base-epoch')).toBe('server-session')

        const unchanged = await storage.fetchChatState('character', 'chat', {
            chat: updated!.baseline,
            sync: updated!.sync,
        })
        expect(unchanged!.baseline).toEqual(updated!.baseline)
        expect(new Headers((fetchMock.mock.calls[2][1] as RequestInit).headers).get('x-chat-base-revision')).toBe('3')
    })

    it('rejects incomplete cache delete acknowledgements', async () => {
        const remove = ['cache/one', 'cache/two']
        fetchMock.mockResolvedValueOnce(Response.json({ count: 1 }))
        await expect(storage.removeCacheKeys(remove)).rejects.toThrow('Incomplete cache batch')
        expect(fetchMock.mock.calls[0]).toMatchObject([
            '/api/assets/batch',
            { method: 'DELETE', body: JSON.stringify(remove) },
        ])
    })

    it('reads batches of stored assets through the binary asset protocol', async () => {
        const entries = [{ key: 'assets/한글.png', value: Uint8Array.of(0, 128, 255) }]
        fetchMock.mockResolvedValueOnce(new Response(encodeAssetBatch(entries)))
        const downloaded = await storage.getItems(entries.map(entry => entry.key))
        expect(fetchMock.mock.calls[0][0]).toBe('/api/assets/batch')
        expect(fetchMock.mock.calls[0][1].method).toBe('POST')
        expect(downloaded.map(entry => ({ key: entry.key, value: [...entry.value] }))).toEqual([
            { key: 'assets/한글.png', value: [0, 128, 255] },
        ])
    })
    it('returns HTTP failures without resending requests', async () => {
        fetchMock
            .mockResolvedValueOnce(new Response('<html>too large</html>', { status: 413 }))
            .mockResolvedValueOnce(new Response('unavailable', { status: 503 }))
            .mockResolvedValueOnce(new Response('missing', { status: 404 }))
        await expect(storage.patchEntities(entityPatch)).rejects.toMatchObject({ status: 413 })
        await expect(storage.fetchChatState('c', 'chat')).rejects.toMatchObject({ status: 503 })
        expect(await storage.fetchChatState('c', 'chat')).toBeNull()
        expect(fetchMock).toHaveBeenCalledTimes(3)
        for (const request of [
            () => storage.fetchBookmarkCatalog(),
            () => storage.fetchKeiClipboard(),
            () => storage.listDrive(),
        ]) {
            fetchMock.mockResolvedValueOnce(
                Response.json({ code: 'DATABASE_LOCKED', details: { busy: 1 } }, { status: 503 }),
            )
            await expect(request()).rejects.toMatchObject({
                status: 503,
                code: 'DATABASE_LOCKED',
                details: { busy: 1 },
            })
        }
    })

    it('preserves field conflicts instead of retrying or turning them into generic failures', async () => {
        fetchMock.mockImplementation(
            async () => new Response(JSON.stringify({ error: 'conflict', currentEtag: 'server' }), { status: 409 }),
        )
        await expect(storage.patchEntities(entityPatch)).resolves.toMatchObject({ conflict: true, etag: 'server' })
        await expect(storage.patchChatContent('character', 'chat', { changes: [] })).rejects.toBeInstanceOf(
            ConflictError,
        )
        expect(fetchMock).toHaveBeenCalledTimes(2)
    })

    it('retries with fresh credentials after token expiry but does not retry a rejected password', async () => {
        vi.mocked(storage.createAuth).mockResolvedValueOnce('expired').mockResolvedValueOnce('fresh')
        fetchMock
            .mockResolvedValueOnce(new Response(JSON.stringify({ code: 'AUTH_TOKEN_EXPIRED' }), { status: 401 }))
            .mockResolvedValueOnce(new Response(bytes))
        expect(new Uint8Array(await storage.getItem('assets/a.png'))).toEqual(bytes)

        expect(fetchMock.mock.calls.map(([, init]) => new Headers(init.headers).get('risu-auth'))).toEqual([
            'expired',
            'fresh',
        ])

        fetchMock.mockClear()
        fetchMock.mockResolvedValueOnce(
            new Response(JSON.stringify({ code: 'AUTH_INVALID_PASSWORD' }), { status: 401 }),
        )
        await expect(storage.getItem('assets/a.png')).rejects.toMatchObject({ code: 'AUTH_INVALID_PASSWORD' })
        expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it('retains server rejection details even in an HTTP 200 response', async () => {
        fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: 'write rejected' })))
        await expect(storage.patchEntities(entityPatch)).rejects.toMatchObject({
            status: 200,
            operation: 'patchEntities',
            serverMessage: 'write rejected',
        })
    })
})

it('fetches fresh cleanup references without replacing the autosave baseline', async () => {
    storage.setDbEtag('accepted')
    storage.setDbRevision(7)
    const result = { kind: 'translation-cache', scannedAt: 1, used: [true] }
    fetchMock.mockResolvedValue(new Response(JSON.stringify(result)))
    expect(await storage.scanContentReferences('translation-cache', ['known text'])).toEqual({
        kind: 'translation-cache',
        scannedAt: 1,
        keys: ['known text'],
    })
    expect(fetchMock).toHaveBeenCalledWith(
        '/api/database/content-references',
        expect.objectContaining({
            method: 'POST',
            cache: 'no-store',
            body: JSON.stringify({ kind: 'translation-cache', candidates: ['known text'] }),
        }),
    )
    expect(storage._lastDbEtag).toBe('accepted')
    expect(storage._lastDbRevision).toBe(7)
})

it('refuses cleanup when the server scan fails or returns malformed data', async () => {
    fetchMock.mockResolvedValueOnce(new Response('failed', { status: 500 }))
    await expect(storage.scanContentReferences('inlay', ['known'])).rejects.toMatchObject({ status: 500 })
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({})))
    await expect(storage.scanContentReferences('inlay', ['known'])).rejects.toThrow(
        'Invalid content reference scan response',
    )
})

it.each([
    { kind: 'translation-cache', scannedAt: 1, keys: ['secret server text'] },
    { kind: 'translation-cache', scannedAt: 1, used: [] },
    { kind: 'translation-cache', scannedAt: 1, used: ['true'] },
])('rejects legacy or incomplete reference results: %j', async response => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(response)))
    await expect(storage.scanContentReferences('translation-cache', ['known'])).rejects.toThrow(
        'Invalid content reference scan response',
    )
})

it('never propagates unsolicited server text or ids from reference responses', async () => {
    fetchMock.mockResolvedValueOnce(
        new Response(
            JSON.stringify({
                kind: 'translation-cache',
                scannedAt: 1,
                used: [true, false],
                keys: ['server secret'],
                totalMessages: 999,
            }),
        ),
    )
    expect(await storage.scanContentReferences('translation-cache', ['known', 'unused'])).toEqual({
        kind: 'translation-cache',
        scannedAt: 1,
        keys: ['known'],
    })
})

it('bounds auth preflight without dispatching a late chat request', async () => {
    vi.useFakeTimers()
    try {
        let finishAuth: () => void
        vi.mocked(storage.createAuth).mockImplementation(
            () =>
                new Promise<string>(resolve => {
                    finishAuth = () => resolve('auth-token')
                }),
        )
        const failed = expect(storage.fetchChatState('c', 'chat')).rejects.toMatchObject({ name: 'TimeoutError' })
        await vi.advanceTimersByTimeAsync(30_000)
        await failed
        finishAuth!()
        await vi.advanceTimersByTimeAsync(0)
        expect(fetchMock).not.toHaveBeenCalled()
        expect(vi.getTimerCount()).toBe(0)
    } finally {
        vi.useRealTimers()
    }
})

it('fails stalled save writes and response bodies so the save loop can retry them', async () => {
    vi.useFakeTimers()
    try {
        fetchMock.mockImplementationOnce(() => new Promise(() => {}))
        const write = expect(storage.patchChatContent('c', 'chat', patch)).rejects.toMatchObject({
            name: 'TimeoutError',
        })
        await vi.advanceTimersByTimeAsync(121_000)
        await write
        fetchMock.mockResolvedValueOnce(new Response(new ReadableStream()))
        const read = expect(storage.getEntityBootstrap()).rejects.toMatchObject({ name: 'TimeoutError' })
        await vi.advanceTimersByTimeAsync(60_000)
        await read
        expect(vi.getTimerCount()).toBe(0)
    } finally {
        vi.useRealTimers()
    }
})

it('shares coded errors between uploaded and server-file backup restores', async () => {
    const code = 'BACKUP_DECRYPTION_FAILED'
    const message = 'Could not decrypt'
    vi.spyOn(storage, 'prepareImport').mockResolvedValue(undefined)
    const event = JSON.stringify({ type: 'error', code, message: 'server fallback' }) + '\n'
    class BackupXHR {
        upload = {}
        status = 200
        responseText = ''
        onprogress?: () => void
        onload?: () => void
        open() {}
        setRequestHeader() {}
        send() {
            this.responseText = event.slice(0, 13)
            this.onprogress?.()
            this.responseText = event
            this.onload?.()
        }
    }
    vi.stubGlobal('XMLHttpRequest', BackupXHR)
    await expect(storage.importBackup(new Blob(['fixture']))).rejects.toThrow(message)
    fetchMock.mockResolvedValueOnce(new Response(event))
    await expect(storage.restoreServerBackup('fixture.bin')).rejects.toThrow(message)
})

describe('NodeStorage entity transport', () => {
    it('does not send an empty entity patch', async () => {
        await expect(storage.patchEntities({ operations: [] })).resolves.toEqual({ success: true })
        expect(fetchMock).not.toHaveBeenCalled()
    })

    it('reads the native entity bootstrap and records its version', async () => {
        const pluginCustomStorage = {
            json: '{ "id": 9007199254740993, "text": "한글" }',
            count: 0,
            enabled: false,
            config: { theme: 'dark' },
        }
        const entries = [
            { target: { kind: 'settings' }, value: { language: 'ko' } },
            { target: { kind: 'plugin-storage' }, value: pluginCustomStorage },
        ]
        fetchMock.mockResolvedValue(
            new Response(
                encode({
                    entries,
                    initialized: true,
                    etag: 'db-etag-4',
                    revision: 4,
                    updatedAt: 100,
                }),
                {
                    status: 200,
                    headers: { 'content-type': 'application/octet-stream' },
                },
            ),
        )

        await expect(storage.getEntityBootstrap()).resolves.toEqual({
            entries,
            initialized: true,
            etag: 'db-etag-4',
            revision: 4,
            updatedAt: 100,
        })
        expect(storage._lastDbEtag).toBe('db-etag-4')
        expect(storage._lastDbRevision).toBe(4)
        expect(fetchMock.mock.calls[0][0]).toBe('/api/cosmos/bootstrap')
        expect(new Headers(fetchMock.mock.calls[0][1].headers).get('accept')).toBe('application/octet-stream')
    })

    it('keeps the same plugin-storage projection mask for reads and patches', async () => {
        fetchMock
            .mockResolvedValueOnce(
                new Response(
                    encode({
                        entries: [
                            { target: { kind: 'settings' }, value: { language: 'en' } },
                            { target: { kind: 'plugin-storage' }, value: {} },
                        ],
                        initialized: true,
                        etag: 'masked-etag',
                        revision: 2,
                    }),
                    { status: 200 },
                ),
            )
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        etag: 'next-etag',
                        revision: 3,
                    }),
                    { status: 200 },
                ),
            )
        storage.setPluginStorageExclusion({
            pluginNames: ['메모리 플러그인'],
            unclassified: true,
        })
        const target = { kind: 'settings' }

        await storage.getEntityBootstrap()
        await storage.patchEntities({
            operations: [{ target, changes: createEntityDelta({ language: 'en' }, { language: 'ko' }, target) }],
        })

        expect(fetchMock.mock.calls[0][0]).toBe('/api/cosmos/bootstrap')
        expect(fetchMock.mock.calls[1][0]).toBe('/api/cosmos/batch')
        const readHeader = new Headers(fetchMock.mock.calls[0][1].headers).get('x-risu-plugin-storage-exclusion')!
        const patchHeader = new Headers(fetchMock.mock.calls[1][1].headers).get('x-risu-plugin-storage-exclusion')
        expect(patchHeader).toBe(readHeader)
        expect(readHeader).toMatch(/^[\x20-\x7e]+$/)
        expect(JSON.parse(readHeader)).toEqual({
            plugins: ['메모리 플러그인'],
            unclassified: true,
        })
    })

    it('reports a first-run initialization race without overwriting it', async () => {
        fetchMock.mockResolvedValue(
            new Response(
                JSON.stringify({
                    currentEtag: 'winner-etag',
                    currentRevision: 1,
                }),
                {
                    status: 409,
                    headers: { 'content-type': 'application/json' },
                },
            ),
        )

        const database = { language: 'en', characters: [] }
        await expect(storage.initializeEntities(database, 0)).resolves.toEqual({
            success: false,
            conflict: true,
            etag: 'winner-etag',
            revision: 1,
        })
        expect(storage._lastDbEtag).toBe('winner-etag')
        expect(storage._lastDbRevision).toBe(1)
        const request = fetchMock.mock.calls[0][1]
        expect(fetchMock.mock.calls[0][0]).toBe('/api/cosmos/initialize')
        expect(request.method).toBe('POST')
        expect(decode(request.body)).toEqual({ entries: databaseToEntities(database), chats: [], expectedRevision: 0 })
        expect(new Headers(request.headers).get('content-type')).toBe('application/octet-stream')
    })
})

it('downloads translation JSON and reports progress on uploaded batches', async () => {
    const json = '{"example":"한글"\n,"other":"🌱"\n}'
    const progress = vi.fn()
    fetchMock.mockResolvedValueOnce(new Response(json, { headers: { 'x-cache-count': '2' } }))
    const blob = await storage.exportTranslations(progress)
    expect(await blob!.text()).toEqual(json)
    expect(progress).toHaveBeenLastCalledWith(2, 2)
    fetchMock.mockResolvedValueOnce(
        new Response('{"type":"update","data":{"processed":2,"total":2,"count":1,"failed":1}}\n{"type":"done"}\n'),
    )
    expect(await storage.importTranslations(blob!, progress)).toEqual({ count: 1, failed: 1 })
    expect(fetchMock.mock.calls[1][1].body).toBe(blob)
})

it('rejects incomplete chat streams instead of exporting a partial file', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{"id":"one","message":[]}\n'))
    const rows = storage.exportChats(['one', 'two'].map(chatId => ({ chaId: 'char', chatId })))
    expect((await rows.next()).value).toMatchObject({ id: 'one' })
    await expect(rows.next()).rejects.toThrow('Incomplete chat export')
})
