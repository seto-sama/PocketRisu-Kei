import { describe, expect, test } from 'vitest'
import { applyModelPresetDefaults } from './dbDefaults'

describe('applyModelPresetDefaults', () => {
    test('initializes v4 model preset storage fields', () => {
        const db: any = {}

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
        const db: any = { modelProfileVisibilityLevel: 'currentOnly' }

        applyModelPresetDefaults(db)

        expect(db.modelProfileVisibilityLevel).toBe('hideDeprecated')
    })

    test.each(['hideDeprecated', 'all'])('preserves the supported %s visibility level', (level) => {
        const db: any = { modelProfileVisibilityLevel: level }

        applyModelPresetDefaults(db)

        expect(db.modelProfileVisibilityLevel).toBe(level)
    })

    test('normalizes the hidden provider filter', () => {
        const db: any = {
            modelProfileHiddenProviderIds: ['openai', 'openai', '', 42, 'anthropic'],
        }

        applyModelPresetDefaults(db)

        expect(db.modelProfileHiddenProviderIds).toEqual(['openai', 'anthropic'])
        expect(db.modelProfileProviderFilterInitialized).toBe(true)
    })

    test('preserves an explicitly initialized provider filter', () => {
        const db: any = {
            modelProfileHiddenProviderIds: [],
            modelProfileProviderFilterInitialized: true,
        }

        applyModelPresetDefaults(db)

        expect(db.modelProfileHiddenProviderIds).toEqual([])
        expect(db.modelProfileProviderFilterInitialized).toBe(true)
    })

    test('normalizes visible provider IDs when present', () => {
        const db: any = {
            modelProfileVisibleProviderIds: ['openai', '', 'openai', 42, 'anthropic'],
        }

        applyModelPresetDefaults(db)

        expect(db.modelProfileVisibleProviderIds).toEqual(['openai', 'anthropic'])
    })

    test('preserves migration metadata and drops legacy official catalog data', () => {
        const existingCache = { schemaVersion: 4, registries: {} as Record<string, unknown> }
        existingCache.registries.official = { fetchedAt: 123, indexVersion: 7 }
        const db: any = {
            modelPresets: [{ id: 'preset-a' }],
            apiKeyPool: { keyA: { id: 'keyA' } },
            modelProfileRegistryCache: existingCache,
            modelProfileRegistryLastFetched: 456,
            modelPresetMigrationVersion: 1,
            modelPresetMigrationAppliedAt: 789,
            modelPresetMigrationReport: { version: 1 },
        }

        applyModelPresetDefaults(db)

        expect(db.modelPresets).toEqual([{ id: 'preset-a' }])
        expect(db.apiKeyPool).toEqual({ keyA: { id: 'keyA' } })
        expect(db.modelProfileRegistryCache).toEqual({ schemaVersion: 4, registries: {} })
        expect(db.modelProfileRegistryLastFetched).toBe(456)
        expect(db.modelPresetMigrationVersion).toBe(1)
        expect(db.modelPresetMigrationAppliedAt).toBe(789)
        expect(db.modelPresetMigrationReport).toEqual({ version: 1 })
    })

    test('removes retired profile revision counters from persisted data', () => {
        const db: any = {
            modelPresets: [{
                id: 'preset-a',
                profileSnapshot: { profileVersion: 3, providerBaseVersion: 2 },
                sourceProfile: {
                    registryId: 'custom',
                    profileId: 'profile-a',
                    profileVersion: 3,
                    providerBaseVersion: 2,
                    fetchedAt: 1,
                },
            }],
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

        applyModelPresetDefaults(db)

        expect(db.modelPresets[0].profileSnapshot.profileVersion).toBeUndefined()
        expect(db.modelPresets[0].profileSnapshot.providerBaseVersion).toBeUndefined()
        expect(db.modelPresets[0].sourceProfile.profileVersion).toBeUndefined()
        expect(db.modelPresets[0].sourceProfile.providerBaseVersion).toBeUndefined()
        expect(db.modelProfileRegistryCache.registries.custom.profiles['profile-a'].version).toBeUndefined()
        expect(db.modelProfileRegistryCache.registries.custom.baseProviders['base-a'].version).toBeUndefined()
    })

    function healthyCache(): any {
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
                                { key: 'apiKey', type: 'string', label: 'API Key', secret: true, mapsTo: { target: 'auth', path: 'apiKey' } },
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

    function degeneratePreset(): any {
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
            userValues: { modelId: 'gpt-x' },
            createdAt: 0,
            updatedAt: 0,
        }
    }

    test('heals a degenerate snapshot (empty uiSchema) from the current registry, preserving userValues', () => {
        const db: any = { modelPresets: [degeneratePreset()], modelProfileRegistryCache: healthyCache() }

        applyModelPresetDefaults(db)

        const snap = db.modelPresets[0].profileSnapshot
        expect(snap.uiSchema.fields.map((f: any) => f.key)).toEqual(['apiKey', 'modelId'])
        expect(snap.schema.map((f: any) => f.key)).toEqual(['apiKey', 'modelId'])
        expect(db.modelPresets[0].userValues).toEqual({ modelId: 'gpt-x' })
    })

    test('leaves a degenerate snapshot untouched when it has no sourceProfile', () => {
        const preset = degeneratePreset()
        delete preset.sourceProfile
        const db: any = { modelPresets: [preset], modelProfileRegistryCache: healthyCache() }

        applyModelPresetDefaults(db)

        expect(db.modelPresets[0].profileSnapshot.uiSchema.fields).toEqual([])
    })

    test('leaves a degenerate snapshot untouched when the registry cannot heal it', () => {
        const preset = degeneratePreset()
        preset.sourceProfile.profileId = 'missing-profile'
        preset.profileSnapshot.profileId = 'missing-profile'
        const db: any = { modelPresets: [preset], modelProfileRegistryCache: healthyCache() }

        applyModelPresetDefaults(db)

        expect(db.modelPresets[0].profileSnapshot.uiSchema.fields).toEqual([])
    })

    test('moves a userValue to orphanValues on heal when its type changed vs the fresh schema', () => {
        const preset = degeneratePreset()
        preset.profileSnapshot.schema = [{ key: 'modelId', type: 'number', label: 'Model' }]
        const db: any = { modelPresets: [preset], modelProfileRegistryCache: healthyCache() }

        applyModelPresetDefaults(db)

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
        const db: any = { modelPresets: [preset], modelProfileRegistryCache: healthyCache() }

        applyModelPresetDefaults(db)

        expect(db.modelPresets[0].userValues).toEqual({ modelId: 'gpt-x' })
        expect(db.modelPresets[0].orphanValues).toEqual({
            olderField: 'older-value',
            removedField: 'legacy-value',
        })
    })

    test('rebuilds a legacy preset whose snapshot object is entirely missing', () => {
        const preset = degeneratePreset()
        delete preset.profileSnapshot
        const db: any = { modelPresets: [preset], modelProfileRegistryCache: healthyCache() }

        expect(() => applyModelPresetDefaults(db)).not.toThrow()
        expect(db.modelPresets[0].profileSnapshot.profileId).toBe('testprofile')
        expect(db.modelPresets[0].profileSnapshot.schema.map((f: any) => f.key))
            .toEqual(['apiKey', 'modelId'])
        expect(db.modelPresets[0].userValues).toEqual({ modelId: 'gpt-x' })
    })

    test('advances sourceProfile.profileUpdatedAt on heal so the update badge does not re-appear', () => {
        const db: any = { modelPresets: [degeneratePreset()], modelProfileRegistryCache: healthyCache() }

        applyModelPresetDefaults(db)

        const sp = db.modelPresets[0].sourceProfile
        expect(sp.profileUpdatedAt).toBe(9999)
    })

    test('heals a preset whose persisted snapshot mirrors the real report (schema:[null], null auth/endpoint)', () => {
        const preset = degeneratePreset()
        preset.profileSnapshot.schema = [null]
        preset.profileSnapshot.auth = null
        preset.profileSnapshot.endpoint = null
        const db: any = { modelPresets: [preset], modelProfileRegistryCache: healthyCache() }

        applyModelPresetDefaults(db)

        const snap = db.modelPresets[0].profileSnapshot
        expect(snap.uiSchema.fields.map((f: any) => f.key)).toEqual(['apiKey', 'modelId'])
        expect(snap.auth).toEqual({ kind: 'bearer', fields: ['apiKey'] })
    })

    test('does not throw at load on a malformed snapshot (missing schema/uiSchema), and heals it', () => {
        const preset = degeneratePreset()
        delete preset.profileSnapshot.schema
        delete preset.profileSnapshot.uiSchema
        const db: any = { modelPresets: [preset], modelProfileRegistryCache: healthyCache() }

        // Updates assume a schema array, so malformed saves must be sanitized before healing.
        expect(() => applyModelPresetDefaults(db)).not.toThrow()
        expect(db.modelPresets[0].profileSnapshot.uiSchema.fields.length).toBe(2)
    })

    function authDroppedPreset(): any {
        return {
            id: 'p3',
            sourceProfile: { registryId: 'custom', profileId: 'testprofile', fetchedAt: 0, profileUpdatedAt: 100 },
            profileSnapshot: {
                profileId: 'testprofile',
                schema: [{ key: 'modelId', type: 'string', label: 'Model' }],
                uiSchema: { groups: [], fields: [{ key: 'modelId', widget: 'combobox', visibility: 'basic' }] },
                auth: { kind: 'bearer', fields: ['apiKey'] },
                endpoint: { kind: 'static', url: 'https://x/v1' },
            },
            userValues: { modelId: 'gpt-x' },
            createdAt: 0,
            updatedAt: 0,
        }
    }

    test('heals a snapshot whose auth.fields declares apiKey but no schema field maps to auth', () => {
        const db: any = { modelPresets: [authDroppedPreset()], modelProfileRegistryCache: healthyCache() }

        applyModelPresetDefaults(db)

        const snap = db.modelPresets[0].profileSnapshot
        const authField = snap.schema.find((f: any) => f?.mapsTo?.target === 'auth')
        expect(authField).toBeTruthy()
        expect(authField.key).toBe('apiKey')
        expect(db.modelPresets[0].userValues).toEqual({ modelId: 'gpt-x' })
    })

    test('does not flag a snapshot that already has an auth-mapped field', () => {
        const healthy: any = {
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
        const db: any = { modelPresets: [healthy], modelProfileRegistryCache: healthyCache() }

        applyModelPresetDefaults(db)

        expect(db.modelPresets[0]).toBe(healthy)
        expect(db.modelPresets[0].updatedAt).toBe(777)
    })

    test('does not heal an intentionally fixed profile with an empty settings form', () => {
        const fixed: any = {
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
        const db: any = { modelPresets: [fixed], modelProfileRegistryCache: healthyCache() }

        applyModelPresetDefaults(db)

        expect(db.modelPresets[0]).toBe(fixed)
        expect(db.modelPresets[0].profileSnapshot.adapterKind).toBe('plugin')
        expect(db.modelPresets[0].profileSnapshot.schema).toEqual([])
        expect(db.modelPresets[0].updatedAt).toBe(444)
    })

    test('strips null elements from persisted profileSnapshot schema/uiSchema arrays', () => {
        const db: any = {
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

        applyModelPresetDefaults(db)

        const snap = db.modelPresets[0].profileSnapshot
        expect(snap.schema).toEqual([{ key: 'apiKey' }, { key: 'modelId' }])
        expect(snap.uiSchema.groups).toEqual([{ id: 'auth' }])
        expect(snap.uiSchema.fields).toEqual([{ key: 'apiKey' }])
    })
})
