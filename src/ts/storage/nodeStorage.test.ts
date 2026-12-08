import { afterEach, expect, it, vi } from 'vitest'
import { sha256Hex } from '../hash'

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
        if (url === '/api/auth/login') {
            return JSON.parse(String(init.body)).password === await sha256Hex('right')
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
