import { describe, expect, test } from 'vitest'
import {
    ModelPresetAdapterError,
    extractErrorMessage,
    normalizeFetchError,
    normalizeHttpStatus,
    parseRetryAfterMs,
    normalizeProviderStreamError,
} from './error'

describe('extractErrorMessage', () => {
    test.each([
        [{ error: { message: 'nested' }, message: 'top-level', error_description: 'description' }, 'nested'],
        [{ message: 'top-level', error_description: 'description', error: 'invalid_grant' }, 'top-level'],
        [{ error_description: 'Bad assertion JWT', error: 'invalid_grant' }, 'invalid_grant: Bad assertion JWT'],
        [{ error_description: 'Bad assertion JWT' }, 'Bad assertion JWT'],
        [{ error: 'invalid_grant' }, 'invalid_grant'],
        [{ unrelated: 'thing' }, null],
    ])('extracts the message from %j in priority order', (body, expected) => {
        expect(extractErrorMessage(JSON.stringify(body))).toBe(expected)
    })

    test('truncates non-JSON body to 200 chars', () => {
        expect(extractErrorMessage('x'.repeat(500))).toBe('x'.repeat(200))
    })

    test('returns null when body is empty', () => {
        expect(extractErrorMessage('')).toBeNull()
    })
})

describe('ModelPresetAdapterError', () => {
    test('applies retry and fallback defaults by error kind', () => {
        for (const [kind, retryable, fallbackEligible] of [
            ['network', true, true],
            ['timeout', true, true],
            ['server', true, true],
            ['parse', true, true],
            ['rate-limit', true, false],
            ['auth', false, false],
            ['invalid-request', false, false],
            ['not-found', false, false],
            ['aborted', false, false],
            ['unsupported', false, false],
            ['unknown', false, false],
        ] as const) {
            expect(new ModelPresetAdapterError(kind, 'failure')).toMatchObject({ retryable, fallbackEligible })
        }
    })

    test('serializes error details and explicit policy overrides', () => {
        const cause = new Error('underlying')
        const err = new ModelPresetAdapterError('server', 'boom', {
            status: 502,
            cause,
            retryable: false,
            fallbackEligible: false,
        })
        expect(err.toAdapterError()).toEqual({
            kind: 'server',
            message: 'boom',
            status: 502,
            retryable: false,
            fallbackEligible: false,
            cause,
        })
    })
})

describe('normalizeFetchError', () => {
    test('returns the same instance if already normalized', () => {
        const original = new ModelPresetAdapterError('network', 'x')
        expect(normalizeFetchError(original)).toBe(original)
    })

    test('AbortError maps to aborted/non-retryable', () => {
        const abort = new Error('aborted')
        abort.name = 'AbortError'
        const err = normalizeFetchError(abort)
        expect(err.kind).toBe('aborted')
        expect(err.retryable).toBe(false)
    })

    test('generic Error maps to network/retryable', () => {
        const err = normalizeFetchError(new Error('fetch failed'))
        expect(err.kind).toBe('network')
        expect(err.retryable).toBe(true)
    })

    test('non-Error value maps to unknown', () => {
        const err = normalizeFetchError('boom')
        expect(err.kind).toBe('unknown')
        expect(err.message).toBe('boom')
    })
})

describe('normalizeHttpStatus', () => {
    test('returns null for 2xx', () => {
        expect(normalizeHttpStatus(200)).toBeNull()
    })

    test.each([
        [401, 'auth'],
        [404, 'not-found'],
        [408, 'timeout'],
        [422, 'invalid-request'],
        [503, 'server'],
        [600, 'unknown'],
    ])('classifies HTTP %i as %s', (status, kind) => {
        expect(normalizeHttpStatus(status)).toMatchObject({ status, kind, message: `HTTP ${status}` })
    })

    test('429 with Retry-After remains retryable', () => {
        const err = normalizeHttpStatus(429, 'Please wait', { retryAfterMs: 2_000 })!
        expect(err.retryable).toBe(true)
        expect(err.retryAfterMs).toBe(2_000)
    })

    test.each([
        [undefined, undefined, true],
        ['Request rejected', 'rate_limit_exceeded', true],
        ['Resource exhausted. Please try again later.', '429', true],
        ['Resource has been exhausted (e.g. check quota).', undefined, false],
    ])('determines retry policy for 429 message %j', (message, providerCode, retryable) => {
        expect(normalizeHttpStatus(429, message, { providerCode })).toMatchObject({
            kind: 'rate-limit',
            retryable,
            fallbackEligible: false,
        })
    })
})

describe('parseRetryAfterMs', () => {
    test('parses delta-seconds', () => {
        expect(parseRetryAfterMs('2.5')).toBe(2_500)
    })

    test('parses an HTTP date relative to now', () => {
        const now = Date.parse('2026-08-23T00:00:00Z')
        expect(parseRetryAfterMs('Sun, 23 Aug 2026 00:00:07 GMT', now)).toBe(7_000)
    })

    test('ignores invalid and negative values', () => {
        expect(parseRetryAfterMs('later')).toBeUndefined()
        expect(parseRetryAfterMs('-1')).toBeUndefined()
        expect(parseRetryAfterMs(null)).toBeUndefined()
    })
})

describe('normalizeProviderStreamError', () => {
    test('uses the normal HTTP classification when a stream payload includes status', () => {
        expect(normalizeProviderStreamError({ status: 503, message: 'busy' }, 'fallback')).toMatchObject({
            kind: 'server',
            retryable: true,
            fallbackEligible: true,
        })
    })

    test('recognizes status-less provider overload messages', () => {
        expect(
            normalizeProviderStreamError(
                {
                    type: 'server_error',
                    message: 'Too many requests',
                },
                'fallback',
            ),
        ).toMatchObject({
            kind: 'rate-limit',
            retryable: true,
            fallbackEligible: false,
        })
    })
})
