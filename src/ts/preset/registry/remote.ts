import { fetchNative } from 'src/ts/network/nativeFetch'
import { readPersistentJson, writePersistentJson } from 'src/ts/storage/persistentKv'
import { DBState } from 'src/ts/stores.svelte'
import { hashText } from 'src/ts/hash'
import type { ModelPreset, RegistryCache } from '../types'
import { getProfileUpdateStatus, type ProfileUpdateStatus } from '../customProfiles'
import { getOfficialRegistryId, loadSpecialRegistry } from './loader'
import { listFilterableProviderGroups, resolveProviderFilterVisibleIds } from './providerFilter'
import {
  buildModelsDevRegistry,
  MODELS_DEV_API_URL,
  type ModelsDevCatalog,
  validateModelsDevCatalog,
} from './modelsDev'

const MODELS_DEV_CACHE_KEY = 'model-presets/models-dev-v1.json'
const REFRESH_INTERVAL_MS = 6 * 60 * 60 * 1000
const LEGACY_OFFICIAL_REGISTRY_ID = 'bundled'
interface PersistedModelsDevCache {
  schemaVersion: 1
  fetchedAt: number
  contentHash: string
  catalog: ModelsDevCatalog
}
export interface SyncResult {
  ok: boolean
  changed: boolean
  downloaded?: boolean
  error?: string
}

let runtimeRegistry: RegistryCache | undefined
let runtimeCatalog: ModelsDevCatalog | undefined
let runtimeFetchedAt = 0
let runtimeHash: string | undefined
let hydratePromise: Promise<void> | undefined
let syncToken = 0

function isRefetchGuarded(lastFetched: number | undefined, now = Date.now()): boolean {
  return lastFetched !== undefined && lastFetched > 0 && now - lastFetched < REFRESH_INTERVAL_MS
}

export function isOfficialRegistryId(registryId: string | undefined): boolean {
  return registryId === getOfficialRegistryId() || registryId === LEGACY_OFFICIAL_REGISTRY_ID
}

async function hydrateRuntimeCache(): Promise<void> {
  if (!hydratePromise) {
    hydratePromise = (async () => {
      try {
        const cached = await readPersistentJson<PersistedModelsDevCache>(MODELS_DEV_CACHE_KEY)
        if (
          !cached ||
          cached.schemaVersion !== 1 ||
          !Number.isFinite(cached.fetchedAt) ||
          typeof cached.contentHash !== 'string' ||
          !validateModelsDevCatalog(cached.catalog)
        ) {
          return
        }
        adoptCatalog(cached.catalog, cached.fetchedAt, cached.contentHash)
      } catch {
        // Cache failures must not hide Developer profiles or prevent a fresh fetch.
      }
    })()
  }
  await hydratePromise
}

function adoptCatalog(catalog: ModelsDevCatalog, fetchedAt: number, contentHash: string): void {
  const db = DBState.db
  runtimeCatalog = catalog
  runtimeRegistry = buildModelsDevRegistry(catalog, fetchedAt)
  runtimeFetchedAt = fetchedAt
  runtimeHash = contentHash
  const providerIds = listFilterableProviderGroups(runtimeRegistry, getOfficialRegistryId()).map(
    provider => provider.id,
  )
  const visibleProviderIds = resolveProviderFilterVisibleIds(providerIds, db.modelProfileVisibleProviderIds)
  db.modelProfileVisibleProviderIds = [...visibleProviderIds].sort()

  // Persist only a reactive revision marker; the catalog belongs in the KV cache.
  db.modelProfileRegistryLastFetched = Math.max(Date.now(), (db.modelProfileRegistryLastFetched ?? 0) + 1)
}

function mergeWithSpecial(registry: RegistryCache | undefined): RegistryCache {
  const registryId = getOfficialRegistryId()
  const special = loadSpecialRegistry().registries[registryId]
  const remote = registry?.registries[registryId]
  return {
    schemaVersion: 4,
    registries: {
      [registryId]: {
        fetchedAt: remote?.fetchedAt ?? 0,
        source: remote?.source,
        contentHash: remote?.contentHash,
        baseProviders: {
          ...(remote?.baseProviders ?? {}),
          ...(special?.baseProviders ?? {}),
        },
        profiles: {
          ...(remote?.profiles ?? {}),
          ...(special?.profiles ?? {}),
        },
      },
    },
  }
}

export async function syncRemoteRegistry(force = false): Promise<SyncResult> {
  try {
    await hydrateRuntimeCache()
    if (!force && runtimeRegistry && isRefetchGuarded(runtimeFetchedAt)) {
      return { ok: true, changed: false, downloaded: false }
    }
    const token = ++syncToken
    let response: Response
    try {
      response = await fetchNative(MODELS_DEV_API_URL, { method: 'GET' })
    } catch (error) {
      return {
        ok: false,
        changed: false,
        downloaded: false,
        error: `models.dev fetch failed: ${(error as Error).message}`,
      }
    }
    if (!response.ok) {
      return {
        ok: false,
        changed: false,
        downloaded: false,
        error: `models.dev fetch failed: HTTP ${response.status}`,
      }
    }
    const raw = await response.text()
    let catalog: unknown
    try {
      catalog = JSON.parse(raw)
    } catch {
      return { ok: false, changed: false, downloaded: true, error: 'models.dev returned invalid JSON' }
    }
    if (!validateModelsDevCatalog(catalog)) {
      return {
        ok: false,
        changed: false,
        downloaded: true,
        error: 'models.dev returned an unsupported catalog shape',
      }
    }
    if (token !== syncToken) return { ok: true, changed: false, downloaded: false }
    const fetchedAt = Date.now()
    // This hash gates UI refreshes; catalog validation is the trust boundary.
    const contentHash = hashText(raw)
    const changed = runtimeHash !== contentHash
    adoptCatalog(catalog, fetchedAt, contentHash)
    try {
      const cache: PersistedModelsDevCache = { schemaVersion: 1, fetchedAt, contentHash, catalog }
      await writePersistentJson(MODELS_DEV_CACHE_KEY, cache)
    } catch {
      // Cache write failures must not discard the usable in-memory catalog.
    }
    return { ok: true, changed, downloaded: true }
  } catch (error) {
    return {
      ok: false,
      changed: false,
      downloaded: false,
      error: `models.dev sync failed: ${(error as Error).message}`,
    }
  }
}

export function getOfficialRegistry(): RegistryCache {
  // Reading the revision marker makes callers react to catalog changes.
  void DBState.db.modelProfileRegistryLastFetched
  return mergeWithSpecial(runtimeRegistry)
}

// Pricing stays in the runtime catalog to avoid persisting it in preset snapshots.
export async function getModelsDevCatalog(): Promise<ModelsDevCatalog | undefined> {
  await syncRemoteRegistry()
  return runtimeCatalog
}

export function getPresetUpdateStatus(preset: ModelPreset): ProfileUpdateStatus {
  const source = preset.sourceProfile
  if (!source?.registryId) return 'none'
  if (isOfficialRegistryId(source.registryId)) {
    const current = getOfficialRegistry().registries[getOfficialRegistryId()]?.profiles?.[source.profileId]
    return getProfileUpdateStatus(current, source.profileUpdatedAt)
  }
  const current = DBState.db.modelProfileRegistryCache?.registries?.[source.registryId]?.profiles?.[source.profileId]
  return getProfileUpdateStatus(current, source.profileUpdatedAt)
}

export function resetModelsDevRuntimeForTests(): void {
  runtimeRegistry = undefined
  runtimeCatalog = undefined
  runtimeFetchedAt = 0
  runtimeHash = undefined
  hydratePromise = undefined
  syncToken = 0
}
