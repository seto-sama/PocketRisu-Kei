import type { ApiKeyPoolEntry, ModelPreset, ModelPresetMigrationSummary, RegistryCache, ResolvedModelProfileSnapshot } from './types'
import { resolveSnapshot } from './registry/snapshot'
import { loadSpecialRegistry } from './registry/loader'
import {
    applyProfileSnapshotUpdate,
    isUsableModelProfileSnapshot,
} from './profileUpdate'

export interface ModelPresetDefaultsTarget {
    modelPresets?: ModelPreset[]
    modelPresetMigrationVersion?: number
    modelPresetMigrationAppliedAt?: number
    modelPresetMigrationReport?: ModelPresetMigrationSummary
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

// Normalize persisted snapshots at load so malformed arrays do not crash UI or request paths.
function sanitizeModelPresetSnapshots(presets: ModelPreset[]): Set<ModelPreset> {
    const structurallyIncomplete = new Set<ModelPreset>()
    for (const preset of presets) {
        const snapshot = preset?.profileSnapshot as any
        // Revisions use timestamps; discard obsolete counters from saved presets.
        if (preset.sourceProfile) {
            delete (preset.sourceProfile as any).profileVersion
            delete (preset.sourceProfile as any).providerBaseVersion
        }
        if (!snapshot) {
            if (preset) structurallyIncomplete.add(preset)
            continue
        }
        delete snapshot.profileVersion
        delete snapshot.providerBaseVersion
        // Preserve the array reference for already-clean snapshots.
        if (!Array.isArray(snapshot.schema)) {
            structurallyIncomplete.add(preset)
            snapshot.schema = []
        } else if (!snapshot.schema.every(Boolean)) {
            structurallyIncomplete.add(preset)
            snapshot.schema = snapshot.schema.filter(Boolean)
        }
        if (!snapshot.uiSchema || typeof snapshot.uiSchema !== 'object') {
            structurallyIncomplete.add(preset)
            snapshot.uiSchema = { groups: [], fields: [] }
        }
        const uiSchema = snapshot.uiSchema
        if (!Array.isArray(uiSchema.groups)) {
            structurallyIncomplete.add(preset)
            uiSchema.groups = []
        } else if (!uiSchema.groups.every(Boolean)) {
            structurallyIncomplete.add(preset)
            uiSchema.groups = uiSchema.groups.filter(Boolean)
        }
        if (!Array.isArray(uiSchema.fields)) {
            structurallyIncomplete.add(preset)
            uiSchema.fields = []
        } else if (!uiSchema.fields.every(Boolean)) {
            structurallyIncomplete.add(preset)
            uiSchema.fields = uiSchema.fields.filter(Boolean)
        }
    }
    return structurallyIncomplete
}

// Empty forms are valid for fixed models; auth fields must map to schema fields.
function isDegenerateSnapshot(s: ResolvedModelProfileSnapshot | undefined): boolean {
    if (!s || !isUsableModelProfileSnapshot(s)) return true
    if ((s.schema.length === 0) !== (s.uiSchema.fields.length === 0)) return true
    const authFields = s.auth.fields
    if (Array.isArray(authFields) && authFields.length > 0) {
        const hasAuthField = s.schema.some((f) => f?.mapsTo?.target === 'auth')
        if (!hasAuthField) return true
    }
    return false
}

// Commit only complete results so load-time healing cannot make a preset worse.
function healDegenerateSnapshots(
    data: ModelPresetDefaultsTarget,
    structurallyIncomplete: ReadonlySet<ModelPreset>,
): void {
    const presets = data.modelPresets
    if (!Array.isArray(presets)) return
    // Imported profiles and Echo load synchronously; models.dev hydrates later.
    const registries: RegistryCache[] = []
    if (data.modelProfileRegistryCache
        && Object.keys(data.modelProfileRegistryCache.registries ?? {}).length > 0) {
        registries.push(data.modelProfileRegistryCache)
    }
    registries.push(loadSpecialRegistry())

    for (let i = 0; i < presets.length; i++) {
        const preset = presets[i]
        if (
            !preset
            || (
                !structurallyIncomplete.has(preset)
                && !isDegenerateSnapshot(preset.profileSnapshot)
            )
        ) continue
        const profileId = preset.sourceProfile?.profileId
        if (!profileId) continue
        const sourceProfile = preset.sourceProfile
        for (const registry of registries) {
            // Malformed registry data must not abort app load.
            try {
                const fresh = resolveSnapshot(registry, profileId)
                if (isDegenerateSnapshot(fresh)) continue
                const profileUpdatedAt = Object.values(registry.registries)
                    .map((entry) => entry.profiles?.[profileId]?.updatedAt)
                    .find((value) => value !== undefined)
                    ?? sourceProfile.profileUpdatedAt
                const updatedAt = Date.now()
                presets[i] = applyProfileSnapshotUpdate(preset, fresh, {
                    now: () => updatedAt,
                    sourceProfile: {
                        ...sourceProfile,
                        profileId: fresh.profileId,
                        fetchedAt: updatedAt,
                        profileUpdatedAt,
                    },
                }).preset
                break
            } catch {
                continue
            }
        }
    }
}

export function applyModelPresetDefaults(data: ModelPresetDefaultsTarget): void {
    if (!Array.isArray(data.modelPresets)) {
        data.modelPresets = []
    }
    const structurallyIncompleteSnapshots = sanitizeModelPresetSnapshots(data.modelPresets)
    if (!data.apiKeyPool || typeof data.apiKeyPool !== 'object' || Array.isArray(data.apiKeyPool)) {
        data.apiKeyPool = {}
    }
    const customEntry = data.modelProfileRegistryCache?.schemaVersion === 4
        ? data.modelProfileRegistryCache.registries?.custom
        : undefined
    for (const profile of Object.values(customEntry?.profiles ?? {})) {
        delete (profile as any).version
    }
    for (const baseProvider of Object.values(customEntry?.baseProviders ?? {})) {
        delete (baseProvider as any).version
    }
    // The official catalog lives in KV; persist only imported profiles here.
    data.modelProfileRegistryCache = {
        schemaVersion: 4,
        registries: customEntry ? { custom: customEntry } : {},
    }
    data.modelProfileRegistryLastFetched ??= 0
    // Map legacy currentOnly to hideDeprecated; models.dev has no outdated status.
    if (
        data.modelProfileVisibilityLevel !== 'all'
        && data.modelProfileVisibilityLevel !== 'hideDeprecated'
    ) {
        data.modelProfileVisibilityLevel = 'hideDeprecated'
    }
    const storedProviderFilter = data.modelProfileHiddenProviderIds
    const hadStoredProviderFilter = Array.isArray(storedProviderFilter)
    data.modelProfileHiddenProviderIds = hadStoredProviderFilter
        ? [...new Set(storedProviderFilter.filter(
            (id): id is string => typeof id === 'string' && id.length > 0,
        ))]
        : []
    if (Array.isArray(data.modelProfileVisibleProviderIds)) {
        data.modelProfileVisibleProviderIds = [...new Set(
            data.modelProfileVisibleProviderIds.filter(
                (id): id is string => typeof id === 'string' && id.length > 0,
            ),
        )]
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
    // Normalize the cache first so healing resolves against current profiles.
    healDegenerateSnapshots(data, structurallyIncompleteSnapshots)
}
