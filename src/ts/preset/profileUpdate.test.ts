import { describe, expect, test } from 'vitest'
import { type ModelPresetProfileTarget, createModelPresetFromProfile, replaceModelPresetProfile } from './profileUpdate'
import { createTestModelPreset, createTestProfileSnapshot } from './adapter/__testFixtures'
import type { BaseProviderDefinition, ModelPreset, ModelProfile, ResolvedModelProfileSnapshot } from './types'

function makeTarget(profile = makeProfile(), base = makeBaseProvider()): ModelPresetProfileTarget {
  return {
    registryId: 'synthetic',
    profileId: profile.id,
    registry: {
      schemaVersion: 4,
      registries: {
        synthetic: {
          fetchedAt: 0,
          baseProviders: { [base.id]: base },
          profiles: { [profile.id]: profile },
        },
      },
    },
  }
}

function makeBaseProvider(overrides: Partial<BaseProviderDefinition> = {}): BaseProviderDefinition {
  return {
    id: 'demo',
    displayName: 'Demo',
    adapterKind: 'openai-compatible',
    authKinds: ['bearer'],
    endpointKinds: ['static'],
    defaultHeaders: { 'Content-Type': 'application/json' },
    requestSchema: [
      {
        key: 'apiKey',
        type: 'string',
        label: 'API Key',
        secret: true,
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
      groups: [{ id: 'credentials', label: 'Credentials', order: 1 }],
      fields: [
        { key: 'apiKey', widget: 'secret', visibility: 'basic', group: 'credentials' },
        { key: 'modelId', widget: 'text', visibility: 'basic', group: 'credentials' },
      ],
    },
    capabilities: ['streaming'],
    sourceUrls: ['https://example.test'],
    ...overrides,
  }
}

function makeProfile(overrides: Partial<ModelProfile> = {}): ModelProfile {
  return {
    id: 'demo:standard',
    displayName: 'Demo Standard',
    providerBaseId: 'demo',
    profileStatus: 'current',
    modelId: 'demo-fast',
    endpoint: { kind: 'static', url: 'https://demo.test/v1/chat/completions' },
    auth: { kind: 'bearer', fields: ['apiKey'] },
    defaults: {},
    schema: [],
    uiSchema: { groups: [], fields: [] },
    sourceUrls: ['https://example.test/profile'],
    ...overrides,
  }
}

function makeSnapshot(overrides: Partial<ResolvedModelProfileSnapshot> = {}) {
  const { requestSchema, uiSchema } = makeBaseProvider()
  return createTestProfileSnapshot({ schema: requestSchema, uiSchema, ...overrides })
}

function makePreset(overrides: Partial<ModelPreset> = {}) {
  return createTestModelPreset({
    profileSnapshot: makeSnapshot(),
    userValues: { apiKey: 'sk-test', modelId: 'demo-fast' },
    sourceProfile: { registryId: 'synthetic', profileId: 'demo:standard', fetchedAt: 100 },
    ...overrides,
  })
}

describe('ModelPreset profile lifecycle', () => {
  test('creates a self-contained preset with seeded defaults and one timestamp', () => {
    const profile = makeProfile({
      updatedAt: 500,
      schema: [
        {
          key: 'verbosity',
          type: 'string',
          label: 'Verbosity',
          default: 'medium',
        },
      ],
      uiSchema: {
        groups: [],
        fields: [{ key: 'verbosity', widget: 'select', visibility: 'basic' }],
      },
    })
    const preset = createModelPresetFromProfile(makeTarget(profile), {
      id: 'new-preset',
      apiKeyRef: 'key-1',
      abilityDefaults: {
        foldSystemPrompt: true,
        alternateRole: true,
      },
      now: () => 900,
    })
    expect(preset).toMatchObject({
      id: 'new-preset',
      name: 'Demo Standard',
      apiKeyRef: 'key-1',
      userValues: { verbosity: 'medium' },
      sourceProfile: {
        registryId: 'synthetic',
        profileId: 'demo:standard',
        fetchedAt: 900,
        profileUpdatedAt: 500,
      },
      foldSystemPrompt: true,
      alternateRole: true,
      createdAt: 900,
      updatedAt: 900,
    })
    expect(preset?.profileSnapshot.modelId).toBe('demo-fast')
  })

  test('replaces a profile through the shared value migration path', () => {
    const profile = makeProfile({
      id: 'demo:replacement',
      displayName: 'Replacement',
      modelId: 'demo-v2',
      updatedAt: 600,
      schema: [{ key: 'verbosity', type: 'string', label: 'Verbosity', default: 'high' }],
      uiSchema: { groups: [], fields: [{ key: 'verbosity', widget: 'select', visibility: 'basic' }] },
    })
    const original = makePreset({ userValues: { apiKey: 'sk-test', modelId: 'custom-model', removed: 'drop-me' } })
    const result = replaceModelPresetProfile(original, makeTarget(profile), { now: () => 950 })
    expect(result?.droppedKeys).toEqual(['removed'])
    expect(result?.preset.userValues).toEqual({
      apiKey: 'sk-test',
      modelId: 'custom-model',
      verbosity: 'high',
    })
    expect(result?.preset.orphanValues).toEqual({ removed: 'drop-me' })
    expect(result?.preset.sourceProfile).toEqual({
      registryId: 'synthetic',
      profileId: 'demo:replacement',
      fetchedAt: 950,
      profileUpdatedAt: 600,
    })
    expect(result?.preset.profileSnapshot.modelId).toBe('demo-v2')
    expect(result?.preset.updatedAt).toBe(950)
    expect(original.profileSnapshot.profileId).toBe('demo:standard')
    expect(original.userValues).toHaveProperty('removed')
  })

  test('moves same-key type changes to orphanValues during replacement', () => {
    const profile = makeProfile({
      id: 'demo:typed-replacement',
      displayName: 'Typed Replacement',
      schema: [
        {
          key: 'verbosity',
          type: 'integer',
          label: 'Verbosity',
          default: 1,
        },
      ],
      uiSchema: {
        groups: [],
        fields: [{ key: 'verbosity', widget: 'number-input', visibility: 'basic' }],
      },
    })
    const currentSnapshot = makeSnapshot()
    currentSnapshot.schema.push({ key: 'verbosity', type: 'string', label: 'Verbosity' })
    currentSnapshot.uiSchema.fields.push({ key: 'verbosity', widget: 'text', visibility: 'basic' })
    const original = makePreset({
      profileSnapshot: currentSnapshot,
      userValues: {
        apiKey: 'sk-test',
        modelId: 'custom-model',
        verbosity: 'high',
      },
      orphanValues: { older: 'kept' },
    })
    const result = replaceModelPresetProfile(original, makeTarget(profile))
    expect(result?.droppedKeys).toEqual(['verbosity'])
    expect(result?.preset.userValues).toEqual({
      apiKey: 'sk-test',
      modelId: 'custom-model',
      verbosity: 1,
    })
    expect(result?.preset.orphanValues).toEqual({
      older: 'kept',
      verbosity: 'high',
    })
    expect(original.userValues.verbosity).toBe('high')
    expect(original.orphanValues).toEqual({ older: 'kept' })
  })
})

describe('replaceModelPresetProfile', () => {
  test('force-refreshes schema UI without revision metadata', () => {
    const preset = makePreset()
    const profile = makeProfile({
      updatedAt: 500,
      schema: [
        {
          key: 'verbosity',
          type: 'string',
          label: 'Verbosity',
          default: 'medium',
        },
      ],
      uiSchema: {
        groups: [{ id: 'connection', label: 'Connection' }],
        fields: [
          {
            key: 'verbosity',
            widget: 'select',
            visibility: 'basic',
            layout: 'row',
            group: 'connection',
          },
        ],
      },
    })
    const result = replaceModelPresetProfile(preset, makeTarget(profile), { now: () => 900 })
    expect(result?.preset.profileSnapshot.uiSchema.fields).toContainEqual(
      expect.objectContaining({
        key: 'verbosity',
        visibility: 'basic',
        layout: 'row',
      }),
    )
    expect(result?.preset.userValues).toEqual({
      apiKey: 'sk-test',
      modelId: 'demo-fast',
      verbosity: 'medium',
    })
    expect(result?.preset.sourceProfile).toEqual({
      registryId: 'synthetic',
      profileId: 'demo:standard',
      fetchedAt: 900,
      profileUpdatedAt: 500,
    })
    expect(result?.preset.updatedAt).toBe(900)
  })

  test('backfills source metadata for a legacy self-contained preset', () => {
    const preset = makePreset({ sourceProfile: undefined })
    const profile = makeProfile({ updatedAt: 700 })
    const result = replaceModelPresetProfile(preset, makeTarget(profile), { now: () => 800 })
    expect(result?.preset.sourceProfile).toEqual({
      registryId: 'synthetic',
      profileId: 'demo:standard',
      fetchedAt: 800,
      profileUpdatedAt: 700,
    })
  })
})
