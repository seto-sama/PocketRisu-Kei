import { describe, expect, test } from 'vitest'
import { appendQuery, applyAuth } from './auth'
import { ModelPresetAdapterError } from './error'
import type { AdapterPreparedRequest } from './types'

function basePrepared(overrides: Partial<AdapterPreparedRequest> = {}): AdapterPreparedRequest {
    return {
        method: 'POST',
        url: 'https://demo.test/v1/chat/completions',
        headers: { 'Content-Type': 'application/json' },
        body: {},
        ...overrides,
    }
}

describe('applyAuth', () => {
    test('none leaves request untouched', () => {
        const result = applyAuth(basePrepared(), { kind: 'none' }, undefined)
        expect(result.headers).toEqual({ 'Content-Type': 'application/json' })
        expect(result.url).toBe('https://demo.test/v1/chat/completions')
    })

    test.each([
        ['bearer', 'sk-test', 'Authorization', 'Bearer sk-test'],
        ['x-api-key', 'ant-1', 'x-api-key', 'ant-1'],
        ['x-goog-api-key', 'goog-1', 'x-goog-api-key', 'goog-1'],
        ['google-service-account', 'ya29.access-token', 'Authorization', 'Bearer ya29.access-token'],
    ] as const)('applies %s auth without mutating input headers', (kind, apiKey, header, expected) => {
        const prepared = basePrepared()
        const result = applyAuth(prepared, { kind }, { apiKey })

        expect(result.headers).toEqual({ 'Content-Type': 'application/json', [header]: expected })
        expect(prepared.headers).toEqual({ 'Content-Type': 'application/json' })
    })

    test.each([
        ['https://demo.test/v1/chat/completions', 'k+1', 'https://demo.test/v1/chat/completions?key=k%2B1'],
        ['https://demo.test/v1?already=here', 'k', 'https://demo.test/v1?already=here&key=k'],
    ])('appends an encoded auth key to %s', (url, apiKey, expected) => {
        expect(applyAuth(basePrepared({ url }), { kind: 'query' }, { apiKey }).url).toBe(expected)
    })

    test.each([
        ['bearer', undefined],
        ['bearer', { apiKey: '' }],
        ['google-service-account', undefined],
    ] as const)('rejects unusable %s credentials: %j', (kind, credential) => {
        let error: unknown
        try {
            applyAuth(basePrepared(), { kind }, credential)
        } catch (caught) {
            error = caught
        }
        expect(error).toBeInstanceOf(ModelPresetAdapterError)
        expect(error).toMatchObject({ kind: 'auth', retryable: false })
    })

    test('replaces existing auth header case-insensitively', () => {
        const result = applyAuth(
            basePrepared({ headers: { authorization: 'Bearer fake', 'Content-Type': 'application/json' } }),
            { kind: 'bearer' },
            { apiKey: 'sk-real' },
        )
        expect(result.headers).toEqual({
            'Content-Type': 'application/json',
            Authorization: 'Bearer sk-real',
        })
    })
})

describe('appendQuery', () => {
    test('escapes key and value', () => {
        expect(appendQuery('https://demo.test/v1', 'a b', 'c=d&e')).toBe(
            'https://demo.test/v1?a%20b=c%3Dd%26e',
        )
    })

    test('appends with & to existing query', () => {
        expect(appendQuery('https://demo.test/v1?x=1', 'y', '2')).toBe(
            'https://demo.test/v1?x=1&y=2',
        )
    })
})
