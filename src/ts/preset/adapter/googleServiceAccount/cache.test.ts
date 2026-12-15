import { describe, expect, test } from 'vitest'
import { makeServiceAccountFixture, makeTokenCacheFixture } from './__testFixtures'

describe('createServiceAccountTokenCache', () => {
    const serviceAccount = makeServiceAccountFixture()

    test.each([
        { remaining: 61, expected: 'token-1' },
        { remaining: 60, expected: 'token-2' },
        { remaining: 59, expected: 'token-2' },
    ])('refreshes within the 60s window ($remaining seconds left)', async ({ remaining, expected }) => {
        let now = 1_000_000
        const { cache } = makeTokenCacheFixture(() => now)
        const first = await cache.getAccessToken({ serviceAccount })
        expect(first).toMatchObject({ accessToken: 'token-1', expiresAtMs: now + 3_600_000 })

        now = first.expiresAtMs - remaining * 1000
        expect((await cache.getAccessToken({ serviceAccount })).accessToken).toBe(expected)
    })

    test('shares one token exchange across concurrent requests for the same key', async () => {
        const { cache, exchange } = makeTokenCacheFixture()
        const results = await Promise.all(Array.from({ length: 3 }, () => cache.getAccessToken({ serviceAccount })))
        expect(results.map(result => result.accessToken)).toEqual(['token-1', 'token-1', 'token-1'])
        expect(exchange).toHaveBeenCalledTimes(1)
    })

    const otherAccount = makeServiceAccountFixture({ clientEmail: 'other@example.test' })
    test.each([
        { key: 'scope', other: { serviceAccount, scope: 'scope-b' } },
        { key: 'account', other: { serviceAccount: otherAccount, scope: 'scope-a' } },
    ])('keeps tokens separate by $key', async ({ other }) => {
        const { cache, exchange } = makeTokenCacheFixture()
        const original = { serviceAccount, scope: 'scope-a' }
        const first = await cache.getAccessToken(original)
        const second = await cache.getAccessToken(other)
        expect(exchange).toHaveBeenCalledWith(expect.objectContaining(original))
        expect(exchange).toHaveBeenCalledWith(expect.objectContaining(other))
        expect(second.accessToken).not.toBe(first.accessToken)
        expect(await cache.getAccessToken(original)).toEqual(first)
    })

    test('retries after a failed exchange', async () => {
        const { cache, exchange } = makeTokenCacheFixture()
        exchange.mockRejectedValueOnce(new Error('simulated fetch failure'))
        await expect(cache.getAccessToken({ serviceAccount })).rejects.toThrow('simulated fetch failure')
        await expect(cache.getAccessToken({ serviceAccount })).resolves.toMatchObject({ accessToken: 'token-1' })
    })

    test('clear() drops cached tokens', async () => {
        const { cache } = makeTokenCacheFixture()
        const first = await cache.getAccessToken({ serviceAccount })
        cache.clear()
        const second = await cache.getAccessToken({ serviceAccount })
        expect(second.accessToken).not.toBe(first.accessToken)
    })

    const aborted = { kind: 'aborted', retryable: false, fallbackEligible: false }

    test('aborting one caller leaves the shared refresh available to another', async () => {
        const { cache, exchange } = makeTokenCacheFixture()
        const controller = new AbortController()
        const first = cache.getAccessToken({ serviceAccount, abortSignal: controller.signal })
        const second = cache.getAccessToken({ serviceAccount })
        controller.abort()

        await expect(first).rejects.toMatchObject(aborted)
        await expect(second).resolves.toMatchObject({ accessToken: 'token-1' })
        expect(exchange).toHaveBeenCalledTimes(1)
        expect(exchange.mock.calls[0][0].abortSignal).toBeUndefined()
    })

    test('rejects an already aborted request without starting an exchange', async () => {
        const { cache, exchange } = makeTokenCacheFixture()
        await expect(cache.getAccessToken({ serviceAccount, abortSignal: AbortSignal.abort() })).rejects.toMatchObject(
            aborted,
        )
        expect(exchange).not.toHaveBeenCalled()
    })

    test('retries after the only caller aborts and the background exchange fails', async () => {
        const { cache, exchange } = makeTokenCacheFixture()
        let rejectExchange!: (error: Error) => void
        exchange.mockReturnValueOnce(
            new Promise((_, reject) => {
                rejectExchange = reject
            }),
        )
        const controller = new AbortController()
        const caller = cache.getAccessToken({ serviceAccount, abortSignal: controller.signal })
        controller.abort()
        await expect(caller).rejects.toMatchObject(aborted)

        rejectExchange(new Error('background exchange failure'))
        await Promise.resolve()
        await expect(cache.getAccessToken({ serviceAccount })).resolves.toMatchObject({ accessToken: 'token-1' })
    })
})
