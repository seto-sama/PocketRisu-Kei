import { describe, expect, test } from 'vitest'
import { createTestModelPreset, createTestProfileSnapshot } from './__testFixtures'
import { ModelPresetAdapterError } from './error'
import { makeServiceAccountJson, makeTokenCacheFixture } from './googleServiceAccount/__testFixtures'
import { resolveAdapterCredential } from './resolveCredential'

describe('resolveAdapterCredential', () => {
    const preset = createTestModelPreset({
        profileSnapshot: createTestProfileSnapshot({
            auth: { kind: 'google-service-account', fields: ['serviceAccountJson'] },
        }),
    })

    test('returns bearer credentials unchanged', async () => {
        const credential = { apiKey: 'sk-bearer' }
        expect(await resolveAdapterCredential({ preset: createTestModelPreset(), credential })).toBe(credential)
    })

    test('exchanges the selected service account for a scoped token without sharing the caller signal', async () => {
        const clientEmail = 'selected@example.test'
        const { cache, exchange } = makeTokenCacheFixture()
        const scope = 'https://www.googleapis.com/auth/aiplatform'
        const result = await resolveAdapterCredential({
            preset,
            credential: { apiKey: makeServiceAccountJson({ client_email: clientEmail }) },
            tokenCache: cache,
            scope,
            abortSignal: new AbortController().signal,
        })
        expect(result).toMatchObject({
            apiKey: 'token-1',
            inlineCredential: {
                kind: 'google-service-account',
                tokenType: 'Bearer',
                clientEmail,
            },
        })
        expect(exchange).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ scope }))
        expect(exchange.mock.calls[0][0].abortSignal).toBeUndefined()
    })

    test.each([
        { credential: undefined, kind: 'auth' },
        { credential: { apiKey: '' }, kind: 'auth' },
        { credential: { apiKey: '{not-json' }, kind: 'invalid-request' },
    ])('rejects $credential with a permanent $kind error', async ({ credential, kind }) => {
        const { cache, exchange } = makeTokenCacheFixture()
        const result = resolveAdapterCredential({ preset, credential, tokenCache: cache })
        await expect(result).rejects.toBeInstanceOf(ModelPresetAdapterError)
        await expect(result).rejects.toMatchObject({ kind, retryable: false, fallbackEligible: false })
        expect(exchange).not.toHaveBeenCalled()
    })
})
