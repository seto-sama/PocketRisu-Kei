import { describe, expect, it } from 'vitest'
import {
    ChatSaveError,
    SaveRetryPolicy,
    isRetryableSaveError,
    storageRequestError,
    StorageRequestError,
} from './storageRequest'

describe('storage error details', () => {
    it('preserves server JSON and plain-text errors with bounded display text', async () => {
        const json = await storageRequestError(
            'save',
            new Response(JSON.stringify({ error: 'disk full' }), { status: 500 }),
        )
        expect(json).toMatchObject({ operation: 'save', status: 500, serverMessage: 'disk full' })
        expect(json.message).toContain('HTTP 500')
        expect(json.message).toContain('disk full')

        const plain = await storageRequestError(
            'save',
            new Response('unavailable\n' + 'x'.repeat(2000), { status: 503 }),
        )
        expect(plain.serverMessage).toHaveLength(512)
        expect(plain.serverMessage).toMatch(/^unavailable x/)
    })

    it('explains proxy 413 responses without displaying the HTML page', async () => {
        const error = await storageRequestError(
            'save',
            new Response('<html>nginx body limit</html>', {
                status: 413,
                headers: { 'content-type': 'text/html' },
            }),
        )
        expect(error.message).toContain('HTTP 413')
        expect(error.message).toContain('request-size limit')
        expect(error.message).not.toContain('<html>')
    })

    it('shows the shared message for coded errors and keeps the server diagnostic separately', async () => {
        const locked = await storageRequestError(
            'save',
            new Response(
                JSON.stringify({
                    code: 'DATABASE_LOCKED',
                    error: 'database is locked',
                }),
                { status: 503 },
            ),
        )
        expect(locked).toMatchObject({ code: 'DATABASE_LOCKED', serverMessage: 'database is locked' })
        expect(locked.message).not.toContain('database is locked')
        expect(new StorageRequestError('save', 503, 'database is locked').message).toContain('database is locked')
    })

    it('keeps failed chat targets and reports the permanent failure of a mixed batch', () => {
        const temporary = new StorageRequestError('patchChatContent', 503, 'unavailable')
        const oversized = new StorageRequestError('patchChatContent', 413)
        const error = new ChatSaveError(
            [
                ['a', '1'],
                ['a', '2'],
            ],
            true,
            [temporary, oversized],
        )
        expect(error).toMatchObject({
            failedChats: [
                ['a', '1'],
                ['a', '2'],
            ],
            metadataSaved: true,
            cause: oversized,
        })
        expect(error.message).toContain(oversized.message)
        expect(isRetryableSaveError(error)).toBe(false)
        expect(
            isRetryableSaveError(new ChatSaveError([['a', 'b']], false, [temporary, new TypeError('Failed to fetch')])),
        ).toBe(true)
    })
})

describe('automatic save retry policy', () => {
    it('continues transient failures at a slower interval and warns once per outage', async () => {
        const policy = new SaveRetryPolicy()
        const failure = new ChatSaveError(
            [
                ['a', '1'],
                ['a', '2'],
            ],
            false,
            [new TypeError('Failed to fetch'), new StorageRequestError('patchChatContent', 503)],
        )
        for (let i = 0; i < 4; i++) {
            expect(policy.recordFailure(failure)).toMatchObject({ retry: true, notify: false })
        }
        expect(policy.recordFailure(failure)).toEqual({ retry: true, notify: true, delayMs: 30_000 })
        expect(policy.recordFailure(failure)).toEqual({ retry: true, notify: false, delayMs: 30_000 })
        await policy.runAttempt(async () => 'saved')
        expect(policy.recordFailure(failure)).toEqual({ retry: true, notify: false, delayMs: 500 })
    })

    it('resets after an acknowledged save or a new attempt after stopping, not a noop', async () => {
        const policy = new SaveRetryPolicy()
        const failure = new Error('unexpected save failure')
        for (let i = 0; i < 4; i++) expect(policy.recordFailure(failure).retry).toBe(true)
        await policy.runAttempt(async () => 'noop')
        expect(policy.recordFailure(failure).retry).toBe(false)
        policy.reset()
        expect(policy.recordFailure(failure).delayMs).toBe(500)
        await policy.runAttempt(async () => 'saved')
        expect(policy.recordFailure(failure).delayMs).toBe(500)
        expect(policy.recordFailure(new StorageRequestError('patchEntities', 413)).retry).toBe(false)
    })
})
