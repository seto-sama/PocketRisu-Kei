import type { ApiKeyPoolEntry, ModelPreset, RegistryCache } from './types'

export interface ModelPresetDefaultsTarget {
  modelPresets?: ModelPreset[]
  apiKeyPool?: Record<string, ApiKeyPoolEntry>
  modelProfileRegistryCache?: RegistryCache
  modelProfileRegistryLastFetched?: number
  // Accept currentOnly only for legacy database migration.
  modelProfileVisibilityLevel?: 'all' | 'hideDeprecated' | 'currentOnly'
  modelProfileVisibleProviderIds?: string[]
  /** Legacy inverse filter, retained only until the next catalog hydration. */
  modelProfileHiddenProviderIds?: string[]
  modelProfileProviderFilterInitialized?: boolean
  modelPresetDefaultMaxContext?: number
  modelPresetDefaultMaxResponse?: number
  modelPresetPromptPresetFirst?: boolean
  modelPresetPromptParamsFirst?: boolean
}

export function applyModelPresetDefaults(data: ModelPresetDefaultsTarget): void {
  if (!Array.isArray(data.modelPresets)) data.modelPresets = []
  if (!data.apiKeyPool || typeof data.apiKeyPool !== 'object' || Array.isArray(data.apiKeyPool)) data.apiKeyPool = {}
  const customEntry =
    data.modelProfileRegistryCache?.schemaVersion === 4 ? data.modelProfileRegistryCache.registries?.custom : undefined
  // The official catalog lives in KV; persist only imported profiles here.
  data.modelProfileRegistryCache = {
    schemaVersion: 4,
    registries: customEntry ? { custom: customEntry } : {},
  }
  data.modelProfileRegistryLastFetched ??= 0
  // Map legacy currentOnly to hideDeprecated; models.dev has no outdated status.
  if (data.modelProfileVisibilityLevel !== 'all' && data.modelProfileVisibilityLevel !== 'hideDeprecated') {
    data.modelProfileVisibilityLevel = 'hideDeprecated'
  }
  const storedProviderFilter = data.modelProfileHiddenProviderIds
  const hadStoredProviderFilter = Array.isArray(storedProviderFilter)
  data.modelProfileHiddenProviderIds = hadStoredProviderFilter
    ? [...new Set(storedProviderFilter.filter((id): id is string => typeof id === 'string' && id.length > 0))]
    : []
  if (Array.isArray(data.modelProfileVisibleProviderIds)) {
    data.modelProfileVisibleProviderIds = [
      ...new Set(
        data.modelProfileVisibleProviderIds.filter((id): id is string => typeof id === 'string' && id.length > 0),
      ),
    ]
  } else {
    data.modelProfileVisibleProviderIds = undefined
  }
  if (typeof data.modelProfileProviderFilterInitialized !== 'boolean') {
    // Preserve existing filters; apply the curated allowlist only to new databases.
    data.modelProfileProviderFilterInitialized = hadStoredProviderFilter
  }
  data.modelPresetDefaultMaxContext ??= 65000
  data.modelPresetDefaultMaxResponse ??= 4096
  data.modelPresetPromptPresetFirst ??= false
  data.modelPresetPromptParamsFirst ??= false
}
