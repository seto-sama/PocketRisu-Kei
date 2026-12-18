import { describe, expect, test } from 'vitest'
import type { BaseProviderDefinition, ModelProfile, RegistryCache } from '../types'
import { loadSpecialRegistry } from './loader'
import { RegistryBaseProviderNotFoundError, RegistryProfileNotFoundError, resolveSnapshot } from './snapshot'

describe('resolveSnapshot', () => {
  test('merges base/profile fields and backfills modelId defaults', () => {
    const base: BaseProviderDefinition = {
      id: 'demo',
      displayName: 'Demo',
      adapterKind: 'openai-compatible',
      authKinds: ['bearer'],
      endpointKinds: ['static'],
      defaultHeaders: { A: 'base' },
      requestSchema: [
        {
          key: 'apiKey',
          type: 'string',
          label: 'API Key',
          mapsTo: { target: 'auth', path: 'apiKey' },
        },
        {
          key: 'modelId',
          type: 'string',
          label: 'Model ID',
          mapsTo: { target: 'body', path: 'model' },
        },
      ],
      uiSchema: {
        groups: [{ id: 'base', label: 'Base' }],
        fields: [{ key: 'apiKey', widget: 'secret', visibility: 'basic' }],
      },
      limits: { known: false, contextWindowTokens: 65536 },
      sourceUrls: [],
    }
    const profile: ModelProfile = {
      id: 'demo:model',
      displayName: 'Model',
      providerBaseId: 'demo',
      profileStatus: 'current',
      modelId: 'model-v1',
      endpoint: { kind: 'static', url: 'https://demo.test/v1/chat/completions' },
      auth: { kind: 'bearer', fields: ['apiKey'] },
      defaults: {},
      schema: [
        {
          key: 'temperature',
          type: 'number',
          label: 'Temperature',
          mapsTo: { target: 'body', path: 'temperature' },
        },
      ],
      uiSchema: {
        groups: [{ id: 'generation', label: 'Generation' }],
        fields: [{ key: 'temperature', widget: 'slider', visibility: 'basic' }],
      },
      limits: { known: true, maxOutputTokens: 8192 },
      sourceUrls: [],
    }
    const registry: RegistryCache = {
      schemaVersion: 4,
      registries: {
        test: {
          fetchedAt: 0,
          baseProviders: { demo: base },
          profiles: { 'demo:model': profile },
        },
      },
    }
    const snapshot = resolveSnapshot(registry, profile.id)
    expect(new Set(snapshot.schema.map(field => field.key))).toEqual(new Set(['apiKey', 'modelId', 'temperature']))
    expect(snapshot.schema.find(field => field.key === 'modelId')?.default).toBe('model-v1')
    expect(new Set(snapshot.uiSchema.groups.map(group => group.id))).toEqual(new Set(['base', 'generation']))
    expect(snapshot.limits).toEqual({
      known: true,
      contextWindowTokens: 65536,
      maxOutputTokens: 8192,
    })
  })

  test('throws typed errors for missing profiles and base providers', () => {
    expect(() => resolveSnapshot(loadSpecialRegistry(), 'missing')).toThrow(RegistryProfileNotFoundError)
    const malformed: RegistryCache = {
      schemaVersion: 4,
      registries: {
        test: {
          fetchedAt: 0,
          baseProviders: {},
          profiles: {
            broken: { id: 'broken', providerBaseId: 'missing' } as ModelProfile,
          },
        },
      },
    }
    expect(() => resolveSnapshot(malformed, 'broken')).toThrow(RegistryBaseProviderNotFoundError)
  })
})
