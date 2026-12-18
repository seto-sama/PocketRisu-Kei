import { resolveSnapshot } from './registry/snapshot'
import { migrateUserValues } from './customProfiles'
import type {
  ModelPreset,
  ModelPresetSourceProfile,
  ModelProfile,
  RegistryCache,
  ResolvedModelProfileSnapshot,
} from './types'
export interface ProfileUpdateOptions {
  now?: () => number
}
export type ModelPresetAbilityDefaults = Partial<
  Pick<ModelPreset, 'foldSystemPrompt' | 'keepFirstSystemPrompt' | 'alternateRole' | 'startWithUserInput'>
>
export interface ModelPresetProfileTarget {
  registry: RegistryCache
  registryId: string
  profileId: string
  /** Transient profiles (currently Plugin API 3.0) remain self-contained. */
  transient?: boolean
}

export interface ModelPresetProfileRefreshResult {
  preset: ModelPreset
  droppedKeys: string[]
}
export interface CreateModelPresetFromProfileOptions extends ProfileUpdateOptions {
  id: string
  name?: string
  apiKeyRef?: string
  abilityDefaults?: ModelPresetAbilityDefaults
}
export interface ReplaceModelPresetProfileOptions extends ProfileUpdateOptions {
  abilityDefaults?: ModelPresetAbilityDefaults
}
interface ResolvedProfileTarget {
  profile: ModelProfile
  snapshot: ResolvedModelProfileSnapshot
}

// Presets must render and dispatch without consulting the source registry.
function isUsableModelProfileSnapshot(snapshot: ResolvedModelProfileSnapshot | null | undefined): boolean {
  return (
    !!snapshot &&
    !!snapshot.auth &&
    !!snapshot.endpoint &&
    Array.isArray(snapshot.schema) &&
    Array.isArray(snapshot.uiSchema?.groups) &&
    Array.isArray(snapshot.uiSchema?.fields)
  )
}

// Transient plugin profiles remain snapshot-only.
export function createModelPresetFromProfile(
  target: ModelPresetProfileTarget,
  options: CreateModelPresetFromProfileOptions,
): ModelPreset | undefined {
  const resolved = resolveProfileTarget(target)
  if (!resolved || !isUsableModelProfileSnapshot(resolved.snapshot)) return undefined
  const updatedAt = (options.now ?? Date.now)()
  const { values } = migrateUserValues(undefined, resolved.snapshot.schema)
  return {
    ...options.abilityDefaults,
    id: options.id,
    name: options.name ?? resolved.profile.displayName,
    profileSnapshot: resolved.snapshot,
    sourceProfile: buildSourceProfile(target, resolved, updatedAt),
    userValues: values,
    apiKeyRef: options.apiKeyRef,
    createdAt: updatedAt,
    updatedAt,
  }
}

export function replaceModelPresetProfile(
  preset: ModelPreset,
  target: ModelPresetProfileTarget,
  options: ReplaceModelPresetProfileOptions = {},
): ModelPresetProfileRefreshResult | undefined {
  const resolved = resolveProfileTarget(target)
  if (!resolved || !isUsableModelProfileSnapshot(resolved.snapshot)) return undefined
  const { values, droppedKeys } = migrateUserValues(preset.userValues, resolved.snapshot.schema, {
    currentSchema: Array.isArray(preset.profileSnapshot?.schema) ? preset.profileSnapshot.schema.filter(Boolean) : [],
  })
  const updatedAt = (options.now ?? Date.now)()
  const orphanValues = preserveDroppedUserValues(preset, droppedKeys)
  return {
    preset: {
      ...preset,
      ...options.abilityDefaults,
      profileSnapshot: resolved.snapshot,
      sourceProfile: buildSourceProfile(target, resolved, updatedAt),
      userValues: values,
      orphanValues,
      updatedAt,
    },
    droppedKeys,
  }
}

function resolveProfileTarget(target: ModelPresetProfileTarget): ResolvedProfileTarget | undefined {
  const entry = target.registry.registries[target.registryId]
  const profile = entry?.profiles?.[target.profileId]
  if (!entry || !profile) return undefined
  return {
    profile,
    snapshot: resolveSnapshot(
      {
        schemaVersion: target.registry.schemaVersion,
        registries: { [target.registryId]: entry },
      },
      target.profileId,
    ),
  }
}

function buildSourceProfile(
  target: ModelPresetProfileTarget,
  resolved: ResolvedProfileTarget,
  fetchedAt: number,
): ModelPresetSourceProfile | undefined {
  if (target.transient) return undefined
  return {
    registryId: target.registryId,
    profileId: resolved.snapshot.profileId,
    fetchedAt,
    profileUpdatedAt: resolved.profile.updatedAt,
  }
}

function preserveDroppedUserValues(
  preset: ModelPreset,
  droppedKeys: readonly string[],
): Record<string, unknown> | undefined {
  const orphanValues = { ...(preset.orphanValues ?? {}) }
  for (const key of droppedKeys) {
    if (Object.prototype.hasOwnProperty.call(preset.userValues ?? {}, key)) orphanValues[key] = preset.userValues[key]
  }
  return Object.keys(orphanValues).length > 0 ? orphanValues : undefined
}
