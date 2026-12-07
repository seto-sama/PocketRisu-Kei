import { afterEach, describe, expect, it, vi } from 'vitest'
import { encode, decode } from 'msgpackr/index-no-eval'
import { createEntityDelta, databaseToEntities } from '../../../shared/entities.mjs'
import { NodeStorage } from './nodeStorage'

vi.mock('src/lang', () => ({ language: {} }))
const alertPassword = vi.hoisted(() => vi.fn())
vi.mock('../alert.svelte', () => ({
    alertInput: vi.fn(),
    alertPassword,
}))
vi.mock('./database.svelte', () => ({ normalizeChat: (value: unknown) => value }))

afterEach(() => {
    vi.unstubAllGlobals()
    alertPassword.mockReset()
})

// Login state is page-wide, so auth tests start from a fresh module.
async function unauthenticatedNodeStorage() {
    vi.resetModules()
    return (await import('./nodeStorage')).NodeStorage
}

it('shares one login across storage instances, so a retry after a wrong password is the last prompt', async () => {
    const logins = ['wrong', 'right']
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
        if (url === '/api/auth/test') return Response.json({ status: 'incorrect' })
        if (url === '/api/auth/crypto') return new Response(`digest:${JSON.parse(String(init.body)).data}`)
        if (url === '/api/auth/login') {
            return JSON.parse(String(init.body)).password === 'digest:right'
                ? Response.json({ status: 'success', token: 'jwt' })
                : Response.json({ code: 'AUTH_INVALID_PASSWORD' }, { status: 401 })
        }
        return Response.json({ ok: true })
    })
    vi.stubGlobal('fetch', fetchMock)
    alertPassword.mockImplementation(async () => logins.shift())

    const Storage = await unauthenticatedNodeStorage()
    const main = new Storage()
    await expect(main.createAuth()).rejects.toThrow()
    await expect(main.createAuth()).resolves.toBe('jwt')
    await expect(new Storage().createAuth()).resolves.toBe('jwt')
    expect(alertPassword).toHaveBeenCalledTimes(2)
})

describe('NodeStorage entity transport', () => {
    it('does not send an empty entity patch', async () => {
        const storage = new NodeStorage()
        const fetchMock = vi.fn()
        vi.stubGlobal('fetch', fetchMock)

        await expect(storage.patchEntities({ operations: [] })).resolves.toEqual({ success: true })
        expect(fetchMock).not.toHaveBeenCalled()
    })

    it('reads the native entity bootstrap and records its version', async () => {
        const storage = new NodeStorage()
        const pluginCustomStorage = { json: '{ "id": 9007199254740993, "text": "한글" }', count: 0, enabled: false, config: { theme: 'dark' } }
        const entries = [
            { target: { kind: 'settings' }, value: { language: 'ko' } },
            { target: { kind: 'plugin-storage' }, value: pluginCustomStorage },
        ]
        const authFetch = vi.fn().mockResolvedValue(new Response(encode({
            entries,
            initialized: true,
            etag: 'db-etag-4',
            revision: 4,
            updatedAt: 100,
        }), {
            status: 200,
            headers: { 'content-type': 'application/octet-stream' },
        }))
        ;(storage as any).authFetch = authFetch

        await expect(storage.getEntityBootstrap()).resolves.toEqual({
            entries,
            initialized: true,
            etag: 'db-etag-4',
            revision: 4,
            updatedAt: 100,
        })
        expect(storage._lastDbEtag).toBe('db-etag-4')
        expect(storage._lastDbRevision).toBe(4)
        expect(authFetch.mock.calls[0][0]).toBe('/api/cosmos/bootstrap')
        expect(authFetch.mock.calls[0][1]).toEqual({
            method: 'GET',
            headers: { accept: 'application/octet-stream' },
        })
    })

    it('keeps the same plugin-storage projection mask for reads and patches', async () => {
        const storage = new NodeStorage()
        const authFetch = vi.fn()
            .mockResolvedValueOnce(new Response(encode({
                entries: [
                    { target: { kind: 'settings' }, value: { language: 'en' } },
                    { target: { kind: 'plugin-storage' }, value: {} },
                ],
                initialized: true,
                etag: 'masked-etag',
                revision: 2,
            }), { status: 200 }))
            .mockResolvedValueOnce(new Response(JSON.stringify({
                etag: 'next-etag',
                revision: 3,
            }), { status: 200 }))
        ;(storage as any).authFetch = authFetch
        storage.setPluginStorageExclusion({
            pluginNames: ['메모리 플러그인'],
            unclassified: true,
        })
        const target = { kind: 'settings' }

        await storage.getEntityBootstrap()
        await storage.patchEntities({ operations: [
            { target, changes: createEntityDelta({ language: 'en' }, { language: 'ko' }, target) },
        ] })

        expect(authFetch.mock.calls[0][0]).toBe('/api/cosmos/bootstrap')
        expect(authFetch.mock.calls[1][0]).toBe('/api/cosmos/batch')
        expect(decode(authFetch.mock.calls[1][1].body)).toEqual({
            operations: [{
                target,
                changes: createEntityDelta({ language: 'en' }, { language: 'ko' }, target),
            }],
        })
        const readHeader = authFetch.mock.calls[0][1].headers['x-risu-plugin-storage-exclusion']
        const patchHeader = authFetch.mock.calls[1][1].headers['x-risu-plugin-storage-exclusion']
        expect(patchHeader).toBe(readHeader)
        expect(readHeader).toMatch(/^[\x20-\x7e]+$/)
        expect(JSON.parse(readHeader)).toEqual({
            plugins: ['메모리 플러그인'],
            unclassified: true,
        })
    })

    it('reports a first-run initialization race without overwriting it', async () => {
        const storage = new NodeStorage()
        const authFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({
            currentEtag: 'winner-etag',
            currentRevision: 1,
        }), {
            status: 409,
            headers: { 'content-type': 'application/json' },
        }))
        ;(storage as any).authFetch = authFetch

        const database = { language: 'en', characters: [] }
        await expect(storage.initializeEntities(database, 0)).resolves.toEqual({
            success: false,
            conflict: true,
            etag: 'winner-etag',
            revision: 1,
        })
        expect(storage._lastDbEtag).toBe('winner-etag')
        expect(storage._lastDbRevision).toBe(1)
        const request = authFetch.mock.calls[0][1]
        expect(authFetch.mock.calls[0][0]).toBe('/api/cosmos/initialize')
        expect(request.method).toBe('POST')
        expect(decode(request.body)).toEqual({ entries: databaseToEntities(database), chats: [], expectedRevision: 0 })
        expect(request.headers['content-type']).toBe('application/octet-stream')
    })
})

it('retries shared authentication after header and response-body timeouts', async () => {
    const Storage = await unauthenticatedNodeStorage()
    vi.useFakeTimers()
    try {
        const storage = new Storage()
        const fetchMock = vi.fn()
            .mockImplementationOnce(() => new Promise(() => {}))
            .mockResolvedValueOnce(new Response(new ReadableStream()))
            .mockResolvedValueOnce(new Response(JSON.stringify({ status: 'ok', token: 'token' })))
            .mockResolvedValueOnce(new Response('{}'))
        vi.stubGlobal('fetch', fetchMock)

        for (let attempt = 0; attempt < 2; attempt++) {
            const failed = expect(storage.createAuth()).rejects.toMatchObject({ name: 'TimeoutError' })
            await vi.advanceTimersByTimeAsync(30_000)
            await failed
        }
        await expect(storage.createAuth()).resolves.toBe('token')
    } finally {
        vi.useRealTimers()
    }
})
