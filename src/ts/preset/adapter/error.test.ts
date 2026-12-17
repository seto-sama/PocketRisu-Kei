import { describe, expect, test } from 'vitest'
import {
  ModelPresetAdapterError,
  extractErrorMessage,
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
})

describe('normalizeHttpStatus', () => {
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
