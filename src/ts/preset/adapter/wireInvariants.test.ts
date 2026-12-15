import { describe, expect, test } from 'vitest'
import { createTestModelPreset as makePreset, createTestProfileSnapshot as makeSnapshot } from './__testFixtures'
import { ModelPresetAdapterError } from './error'
import { resolveWireModelId } from './wireInvariants'

function modelPreset(userValues: Record<string, unknown>, defaultModel?: string) {
    return makePreset({
        userValues,
        profileSnapshot: makeSnapshot({
            modelId: 'snapshot-model',
            schema: [
                {
                    key: 'modelId',
                    type: 'string',
                    label: 'Model ID',
                    default: defaultModel,
                    mapsTo: { target: 'body', path: 'model' },
                },
            ],
        }),
    })
}

describe('resolveWireModelId', () => {
    test.each([
        { userValues: { modelId: 'gpt-5' }, defaultModel: 'fallback-model', expected: 'gpt-5' },
        { userValues: {}, defaultModel: 'fallback-model', expected: 'fallback-model' },
        { userValues: {}, defaultModel: undefined, expected: 'snapshot-model' },
    ])('selects $expected in user, schema, snapshot order', ({ userValues, defaultModel, expected }) => {
        expect(resolveWireModelId(modelPreset(userValues, defaultModel))).toBe(expected)
    })

    test.each(['', null, 42])('rejects explicit modelId %j even with a fallback', modelId => {
        const preset = modelPreset({ modelId }, 'fallback-model')
        expect(() => resolveWireModelId(preset)).toThrowError(ModelPresetAdapterError)
    })

    test('normalizes a Cloudflare catalog model at the shared wire boundary', () => {
        const preset = makePreset({
            profileSnapshot: makeSnapshot({
                endpoint: { kind: 'cloudflare-ai', path: 'messages' },
                schema: [],
                modelId: 'anthropic/claude-opus-4-6',
            }),
        })

        expect(resolveWireModelId(preset)).toBe('anthropic/claude-opus-4.6')
    })

    test('throws invalid-request with vendor name when no source provides a modelId', () => {
        const preset = makePreset({
            profileSnapshot: makeSnapshot({ schema: [], modelId: '' }),
        })
        expect(() => resolveWireModelId(preset, { vendorName: 'Google Gemini' })).toThrowError(
            expect.objectContaining({
                kind: 'invalid-request',
                retryable: false,
                message: expect.stringContaining('Google Gemini'),
            }),
        )
    })
})
