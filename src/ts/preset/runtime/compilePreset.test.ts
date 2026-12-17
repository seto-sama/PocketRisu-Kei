import { describe, expect, test } from 'vitest'
import type { AdapterKind, ModelPreset } from '../types'
import { compileModelPreset } from './compilePreset'

function preset(adapterKind: AdapterKind, overrides: Partial<ModelPreset> = {}): ModelPreset {
  return {
    id: 'preset',
    name: 'Preset',
    profileSnapshot: {
      profileId: 'profile',
      providerBaseId: 'provider',
      adapterKind,
      auth: { kind: 'bearer', fields: ['apiKey'] },
      endpoint: { kind: 'static', url: 'https://example.test/v1' },
      modelId: 'model',
      schema: [
        {
          key: 'max_tokens',
          type: 'integer',
          label: 'Max output',
          default: 4096,
          mapsTo: { target: 'body', path: 'max_tokens' },
        },
      ],
      uiSchema: { groups: [], fields: [] },
      defaults: {},
      capabilities: ['streaming', 'tools', 'vision'],
    },
    userValues: {},
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  }
}

describe('compileModelPreset', () => {
  test('resolves adapter, effective features, behavior, and generation once', () => {
    const source = preset('openai-compatible', {
      toolUse: true,
      foldSystemPrompt: true,
      alternateRole: true,
      userValues: { max_tokens: 8192 },
    })
    const compiled = compileModelPreset(source)
    expect(compiled.backend).toBe('http')
    expect(compiled.adapterKind).toBe('openai-compatible')
    expect(compiled.preset).toBe(source)
    expect(compiled.features).toMatchObject({
      streaming: true,
      tools: true,
      vision: true,
    })
    expect(compiled.availability).toMatchObject({
      streaming: true,
      tools: true,
      vision: true,
      jsonSchema: false,
    })
    expect(compiled.behavior).toMatchObject({
      canFoldSystemPrompt: true,
      foldSystemPrompt: true,
      alternateRole: true,
    })
    expect(compiled.generation.maxOutputTokens).toBe(8192)
  })

  test('turns the Custom profile into a request-scoped concrete adapter view', () => {
    const source = preset('custom', {
      imageInput: true,
      toolUse: true,
      foldSystemPrompt: false,
      keepFirstSystemPrompt: false,
      userValues: {
        customFormat: 'google-gemini',
        customFlag_hasAudioInput: true,
      },
    })
    const compiled = compileModelPreset(source)
    expect(compiled.backend).toBe('http')
    expect(compiled.adapterKind).toBe('google-gemini')
    expect(compiled.sourcePreset).toBe(source)
    expect(compiled.preset).not.toBe(source)
    expect(compiled.behavior).toMatchObject({
      canFoldSystemPrompt: false,
      foldSystemPrompt: true,
      keepFirstSystemPrompt: true,
    })
    expect(compiled.features).toMatchObject({
      tools: true,
      vision: true,
      audioInput: true,
    })
    expect(compiled.availability.jsonSchema).toBe(true)
    expect(compiled.features.jsonSchema).toBe(false)
    expect(source.profileSnapshot.capabilities).toEqual(['streaming', 'tools', 'vision'])
  })

  test('gates request-scoped JSON Schema on both adapter and profile support', () => {
    const jsonPreset = preset('openai-compatible', {
      profileSnapshot: {
        ...preset('openai-compatible').profileSnapshot,
        capabilities: ['json'],
      },
    })
    const notRequested = compileModelPreset(jsonPreset)
    expect(notRequested.availability.jsonSchema).toBe(true)
    expect(notRequested.features.jsonSchema).toBe(false)
    const enabled = compileModelPreset(jsonPreset, { jsonSchemaRequested: true })
    expect(enabled.availability.jsonSchema).toBe(true)
    expect(enabled.features.jsonSchema).toBe(true)
    const undeclared = compileModelPreset(
      preset('openai-compatible', {
        profileSnapshot: {
          ...preset('openai-compatible').profileSnapshot,
          capabilities: [],
        },
      }),
      { jsonSchemaRequested: true },
    )
    expect(undeclared.availability.jsonSchema).toBe(false)
    expect(undeclared.features.jsonSchema).toBe(false)
    const unsupportedWire = compileModelPreset(
      preset('amazon-bedrock', {
        profileSnapshot: {
          ...preset('amazon-bedrock').profileSnapshot,
          capabilities: ['json'],
        },
      }),
      { jsonSchemaRequested: true },
    )
    expect(unsupportedWire.availability.jsonSchema).toBe(false)
    expect(unsupportedWire.features.jsonSchema).toBe(false)
  })
})
