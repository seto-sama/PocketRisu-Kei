import { describe, expect, test } from 'vitest'
import { applyModelPresetDefaults, type ModelPresetDefaultsTarget } from './dbDefaults'

// Saved profiles may predate the current schema or contain incomplete fields.
function applyPersistedDefaults(data: Partial<Record<keyof ModelPresetDefaultsTarget, unknown>>) {
  applyModelPresetDefaults(data as ModelPresetDefaultsTarget)
}

describe('applyModelPresetDefaults', () => {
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
})
