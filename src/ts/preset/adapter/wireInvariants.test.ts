import { describe, expect, test } from 'vitest'
import { createTestModelPreset as makePreset, createTestProfileSnapshot as makeSnapshot } from './__testFixtures'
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
})
