// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { encode, decode } from 'msgpackr/index-no-eval'

vi.mock('../alert.svelte', () => ({ alertInput: vi.fn(), alertPassword: vi.fn() }))
vi.mock('./database.svelte', () => ({ normalizeChat: (value: unknown) => value }))

import { ConflictError, NodeStorage } from './nodeStorage'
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
      expect(index === 0 ? decode(request.body) : JSON.parse(request.body)).toEqual(index === 0 ? entityPatch : patch)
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
      fetchMock.mockResolvedValueOnce(Response.json({ code: 'DATABASE_LOCKED', details: { busy: 1 } }, { status: 503 }))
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
    await expect(storage.patchChatContent('character', 'chat', { changes: [] })).rejects.toBeInstanceOf(ConflictError)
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
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ code: 'AUTH_INVALID_PASSWORD' }), { status: 401 }))
    await expect(storage.getItem('assets/a.png')).rejects.toMatchObject({ code: 'AUTH_INVALID_PASSWORD' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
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

describe('NodeStorage entity transport', () => {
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
    const snapshot = await storage.getBootstrapDatabase()
    expect(snapshot).toEqual({
      database: { language: 'ko', pluginCustomStorage, characters: [] },
      entries,
      initialized: true,
      etag: 'db-etag-4',
      revision: 4,
      updatedAt: 100,
    })
    expect(storage.getDbRevision()).toBe(4)
    expect(storage.getBootstrapRevision()).toBeNull()
    storage.markBootstrapApplied(snapshot.revision)
    storage.markBootstrapApplied(3)
    expect(storage.getBootstrapRevision()).toBe(4)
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
