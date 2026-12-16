import { describe, expect, test } from 'vitest'
import { applyModelPresetDefaults, type ModelPresetDefaultsTarget } from './dbDefaults'

// Saved profiles may predate the current schema or contain incomplete fields.
function applyPersistedDefaults(data: Partial<Record<keyof ModelPresetDefaultsTarget, unknown>>) {
    applyModelPresetDefaults(data as ModelPresetDefaultsTarget)
}

describe('applyModelPresetDefaults', () => {
    test('initializes v4 model preset storage fields', () => {
        const db: ModelPresetDefaultsTarget = {}

        applyModelPresetDefaults(db)

        expect(db.modelPresets).toEqual([])
        expect(db.apiKeyPool).toEqual({})
        expect(db.modelProfileRegistryCache).toEqual({
            schemaVersion: 4,
            registries: {},
        })
        expect(db.modelProfileRegistryLastFetched).toBe(0)
        expect(db.modelProfileVisibilityLevel).toBe('hideDeprecated')
        expect(db.modelProfileHiddenProviderIds).toEqual([])
        expect(db.modelProfileVisibleProviderIds).toBeUndefined()
        expect(db.modelProfileProviderFilterInitialized).toBe(false)
    })

    test('migrates the removed current-only visibility level', () => {
        const db = { modelProfileVisibilityLevel: 'currentOnly' }

        applyPersistedDefaults(db)

        expect(db.modelProfileVisibilityLevel).toBe('hideDeprecated')
    })

    test.each(['hideDeprecated', 'all'])('preserves the supported %s visibility level', level => {
        const db = { modelProfileVisibilityLevel: level }

        applyPersistedDefaults(db)

        expect(db.modelProfileVisibilityLevel).toBe(level)
    })

    test('normalizes the hidden provider filter', () => {
        const db = {
            modelProfileHiddenProviderIds: ['openai', 'openai', '', 42, 'anthropic'],
        }

        applyPersistedDefaults(db)

        expect(db.modelProfileHiddenProviderIds).toEqual(['openai', 'anthropic'])
        expect(db).toMatchObject({ modelProfileProviderFilterInitialized: true })
    })

    test('preserves an explicitly initialized provider filter', () => {
        const db = {
            modelProfileHiddenProviderIds: [],
            modelProfileProviderFilterInitialized: true,
        }

        applyPersistedDefaults(db)

        expect(db.modelProfileHiddenProviderIds).toEqual([])
        expect(db).toMatchObject({ modelProfileProviderFilterInitialized: true })
    })

    test('normalizes visible provider IDs when present', () => {
        const db = {
            modelProfileVisibleProviderIds: ['openai', '', 'openai', 42, 'anthropic'],
        }

        applyPersistedDefaults(db)

        expect(db.modelProfileVisibleProviderIds).toEqual(['openai', 'anthropic'])
    })

    test('drops legacy official catalog data', () => {
        const existingCache = { schemaVersion: 4, registries: {} as Record<string, unknown> }
        existingCache.registries.official = { fetchedAt: 123, indexVersion: 7 }
        const db = {
            modelPresets: [{ id: 'preset-a' }],
            apiKeyPool: { keyA: { id: 'keyA' } },
            modelProfileRegistryCache: existingCache,
            modelProfileRegistryLastFetched: 456,
        }

        applyPersistedDefaults(db)

        expect(db.modelPresets).toEqual([{ id: 'preset-a' }])
        expect(db.apiKeyPool).toEqual({ keyA: { id: 'keyA' } })
        expect(db.modelProfileRegistryCache).toEqual({ schemaVersion: 4, registries: {} })
        expect(db.modelProfileRegistryLastFetched).toBe(456)
    })

    test('removes retired profile revision counters from persisted data', () => {
        const db = {
            modelPresets: [
                {
                    id: 'preset-a',
                    profileSnapshot: { profileVersion: 3, providerBaseVersion: 2 },
                    sourceProfile: {
                        registryId: 'custom',
                        profileId: 'profile-a',
                        profileVersion: 3,
                        providerBaseVersion: 2,
                        fetchedAt: 1,
                    },
                },
            ],
            modelProfileRegistryCache: {
                schemaVersion: 4,
                registries: {
                    custom: {
                        fetchedAt: 1,
                        profiles: { 'profile-a': { id: 'profile-a', version: 3 } },
                        baseProviders: { 'base-a': { id: 'base-a', version: 2 } },
                    },
                },
            },
        }

        applyPersistedDefaults(db)

        expect(db.modelPresets[0].profileSnapshot.profileVersion).toBeUndefined()
        expect(db.modelPresets[0].profileSnapshot.providerBaseVersion).toBeUndefined()
        expect(db.modelPresets[0].sourceProfile.profileVersion).toBeUndefined()
        expect(db.modelPresets[0].sourceProfile.providerBaseVersion).toBeUndefined()
        expect(db.modelProfileRegistryCache.registries.custom.profiles['profile-a'].version).toBeUndefined()
        expect(db.modelProfileRegistryCache.registries.custom.baseProviders['base-a'].version).toBeUndefined()
    })

    function healthyCache() {
        return {
            schemaVersion: 4,
            registries: {
                custom: {
                    fetchedAt: 1,
                    baseProviders: {
                        testbase: {
                            id: 'testbase',
                            adapterKind: 'openai-compatible',
                            requestSchema: [
                                {
                                    key: 'apiKey',
                                    type: 'string',
                                    label: 'API Key',
                                    secret: true,
                                    mapsTo: { target: 'auth', path: 'apiKey' },
                                },
                                { key: 'modelId', type: 'string', label: 'Model' },
                            ],
                            uiSchema: {
                                groups: [],
                                fields: [
                                    { key: 'apiKey', widget: 'secret', visibility: 'basic' },
                                    { key: 'modelId', widget: 'combobox', visibility: 'basic' },
                                ],
                            },
                        },
                    },
                    profiles: {
                        testprofile: {
                            id: 'testprofile',
                            providerBaseId: 'testbase',
                            auth: { kind: 'bearer', fields: ['apiKey'] },
                            endpoint: { kind: 'static', url: 'https://x/v1' },
                            modelId: '',
                            schema: [],
                            uiSchema: { groups: [], fields: [] },
                            defaults: {},
                            updatedAt: 9999,
                        },
                    },
                },
            },
        }
    }

    function degeneratePreset() {
        return {
            id: 'p1',
            sourceProfile: { registryId: 'custom', profileId: 'testprofile', fetchedAt: 0, profileUpdatedAt: 100 },
            profileSnapshot: {
                profileId: 'testprofile',
                schema: [{ key: 'modelId', type: 'string', label: 'Model' }],
                uiSchema: { groups: [], fields: [] },
                auth: { kind: 'bearer', fields: ['apiKey'] },
                endpoint: { kind: 'static', url: 'https://x/v1' },
            },
            userValues: { modelId: 'gpt-x' } as Record<string, unknown>,
            orphanValues: undefined as Record<string, unknown> | undefined,
            createdAt: 0,
            updatedAt: 0,
        }
    }

    test.each<[string, (preset: ReturnType<typeof degeneratePreset>) => void]>([
        ['empty settings form', () => {}],
        [
            'missing snapshot',
            preset => {
                delete preset.profileSnapshot
            },
        ],
        [
            'null schema entries and auth/endpoint',
            preset => {
                Object.assign(preset.profileSnapshot, { schema: [null], auth: null, endpoint: null })
            },
        ],
        [
            'missing schema and UI schema',
            preset => {
                delete preset.profileSnapshot.schema
                delete preset.profileSnapshot.uiSchema
            },
        ],
        [
            'missing auth schema mapping',
            preset => {
                preset.profileSnapshot.uiSchema.fields = [{ key: 'modelId', widget: 'combobox', visibility: 'basic' }]
            },
        ],
    ])('repairs a snapshot with %s without losing values or leaving an update badge', (_label, corrupt) => {
        const preset = degeneratePreset()
        corrupt(preset)
        const db = { modelPresets: [preset], modelProfileRegistryCache: healthyCache() }

        applyPersistedDefaults(db)

        expect(db.modelPresets[0]).toMatchObject({
            profileSnapshot: {
                profileId: 'testprofile',
                schema: [{ key: 'apiKey', mapsTo: { target: 'auth', path: 'apiKey' } }, { key: 'modelId' }],
                uiSchema: { fields: [{ key: 'apiKey' }, { key: 'modelId' }] },
                auth: { kind: 'bearer', fields: ['apiKey'] },
                endpoint: { kind: 'static', url: 'https://x/v1' },
            },
            userValues: { modelId: 'gpt-x' },
            sourceProfile: { profileUpdatedAt: 9999 },
        })
    })

    test('leaves a degenerate snapshot untouched when it has no sourceProfile', () => {
        const preset = degeneratePreset()
        delete preset.sourceProfile
        const db = { modelPresets: [preset], modelProfileRegistryCache: healthyCache() }

        applyPersistedDefaults(db)

        expect(db.modelPresets[0].profileSnapshot.uiSchema.fields).toEqual([])
    })

    test('leaves a degenerate snapshot untouched when the registry cannot heal it', () => {
        const preset = degeneratePreset()
        preset.sourceProfile.profileId = 'missing-profile'
        preset.profileSnapshot.profileId = 'missing-profile'
        const db = { modelPresets: [preset], modelProfileRegistryCache: healthyCache() }

        applyPersistedDefaults(db)

        expect(db.modelPresets[0].profileSnapshot.uiSchema.fields).toEqual([])
    })

    test('moves a userValue to orphanValues on heal when its type changed vs the fresh schema', () => {
        const preset = degeneratePreset()
        preset.profileSnapshot.schema = [{ key: 'modelId', type: 'number', label: 'Model' }]
        const db = { modelPresets: [preset], modelProfileRegistryCache: healthyCache() }

        applyPersistedDefaults(db)

        const healed = db.modelPresets[0]
        expect(healed.userValues).toEqual({})
        expect(healed.orphanValues).toEqual({ modelId: 'gpt-x' })
    })

    test('preserves existing orphans while moving removed values during structural repair', () => {
        const preset = degeneratePreset()
        preset.profileSnapshot.schema.push({
            key: 'removedField',
            type: 'string',
            label: 'Removed',
        })
        preset.userValues.removedField = 'legacy-value'
        preset.orphanValues = { olderField: 'older-value' }
        const db = { modelPresets: [preset], modelProfileRegistryCache: healthyCache() }

        applyPersistedDefaults(db)

        expect(db.modelPresets[0].userValues).toEqual({ modelId: 'gpt-x' })
        expect(db.modelPresets[0].orphanValues).toEqual({
            olderField: 'older-value',
            removedField: 'legacy-value',
        })
    })

    test('does not flag a snapshot that already has an auth-mapped field', () => {
        const healthy = {
            id: 'p4',
            sourceProfile: { registryId: 'bundled', profileId: 'testprofile', fetchedAt: 0 },
            profileSnapshot: {
                profileId: 'testprofile',
                schema: [
                    { key: 'apiKey', type: 'string', label: 'API Key', mapsTo: { target: 'auth', path: 'apiKey' } },
                    { key: 'modelId', type: 'string', label: 'Model' },
                ],
                uiSchema: { groups: [], fields: [{ key: 'apiKey', widget: 'secret', visibility: 'basic' }] },
                auth: { kind: 'bearer', fields: ['apiKey'] },
                endpoint: { kind: 'static', url: 'https://x/v1' },
            },
            userValues: {},
            updatedAt: 777,
        }
        const db = { modelPresets: [healthy], modelProfileRegistryCache: healthyCache() }

        applyPersistedDefaults(db)

        expect(db.modelPresets[0]).toBe(healthy)
        expect(db.modelPresets[0].updatedAt).toBe(777)
    })

    test('does not heal an intentionally fixed profile with an empty settings form', () => {
        const fixed = {
            id: 'fixed',
            sourceProfile: {
                registryId: 'custom',
                profileId: 'testprofile',
                fetchedAt: 0,
            },
            profileSnapshot: {
                profileId: 'testprofile',
                providerBaseId: 'developer-plugin',
                adapterKind: 'plugin',
                modelId: 'pluginmodel:::fixed',
                schema: [],
                uiSchema: { groups: [], fields: [] },
                auth: { kind: 'none', fields: [] },
                endpoint: { kind: 'static', url: 'plugin://fixed' },
                defaults: {},
            },
            userValues: {},
            updatedAt: 444,
        }
        const db = { modelPresets: [fixed], modelProfileRegistryCache: healthyCache() }

        applyPersistedDefaults(db)

        expect(db.modelPresets[0]).toBe(fixed)
        expect(db.modelPresets[0].profileSnapshot.adapterKind).toBe('plugin')
        expect(db.modelPresets[0].profileSnapshot.schema).toEqual([])
        expect(db.modelPresets[0].updatedAt).toBe(444)
    })

    test('strips null elements from persisted profileSnapshot schema/uiSchema arrays', () => {
        const db = {
            modelPresets: [
                {
                    id: 'preset-legacy',
                    profileSnapshot: {
                        schema: [{ key: 'apiKey' }, null, { key: 'modelId' }],
                        uiSchema: {
                            groups: [{ id: 'auth' }, null],
                            fields: [null, { key: 'apiKey' }],
                        },
                    },
                },
            ],
        }

        applyPersistedDefaults(db)

        const snap = db.modelPresets[0].profileSnapshot
        expect(snap.schema).toEqual([{ key: 'apiKey' }, { key: 'modelId' }])
        expect(snap.uiSchema.groups).toEqual([{ id: 'auth' }])
        expect(snap.uiSchema.fields).toEqual([{ key: 'apiKey' }])
    })
})
