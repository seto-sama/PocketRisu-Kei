import { getDatabase } from 'src/ts/storage/database.svelte'
import type { ApiKeyPoolEntry, BaseProviderDefinition } from './types'
import { createEntityId } from 'src/ts/id';
import { isAlwaysVisibleSpecialProfile } from './registry/providerFilter'

const API_KEY_PROVIDER_ALIASES: Readonly<Record<string, string>> = {
    'cloudflare-workers-ai': 'cloudflare',
    'cloudflare-ai-gateway': 'cloudflare',
}

export interface ApiKeyProviderOption {
    id: string
    name: string
}

export function normalizeApiKeyProvider(provider: string | undefined): string | undefined {
    if (!provider) return undefined
    const withoutWireSuffix = provider.replace(/--(?:anthropic|responses)$/, '')
    return API_KEY_PROVIDER_ALIASES[withoutWireSuffix] ?? withoutWireSuffix
}

// Keep shared keys visible while any provider that uses them remains visible.
// Voyage and NovelAI are used outside model profiles.
export function listApiKeyProviderOptions(
    baseProviders: Record<string, BaseProviderDefinition>,
    hiddenProviderIds: ReadonlySet<string> = new Set(),
): ApiKeyProviderOption[] {
    const options = new Map<string, ApiKeyProviderOption>()
    for (const provider of Object.values(baseProviders)) {
        if (isAlwaysVisibleSpecialProfile(provider)) continue
        const groupId = provider.providerGroupId ?? provider.id
        if (hiddenProviderIds.has(groupId)) continue

        const id = normalizeApiKeyProvider(provider.id) ?? provider.id
        const name = id === 'cloudflare'
            ? 'Cloudflare'
            : provider.providerGroupDisplayName ?? provider.displayName
        if (!options.has(id)) options.set(id, { id, name })
    }

    options.set('voyage', { id: 'voyage', name: 'Voyage' })
    options.set('novelai', { id: 'novelai', name: 'NovelAI' })
    return [...options.values()].sort((a, b) =>
        a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
    )
}

// Assign a fresh pool reference so Svelte 5 updates manager and picker views.

export function listApiKeys(provider?: string): ApiKeyPoolEntry[] {
    const pool = getDatabase().apiKeyPool ?? {}
    const all = Object.values(pool)
    const normalizedProvider = normalizeApiKeyProvider(provider)
    const filtered = normalizedProvider
        ? all.filter((e) => e.provider === normalizedProvider)
        : all
    return sortApiKeys(filtered)
}

export function getDefaultApiKeyRef(provider?: string): string | undefined {
    return listApiKeys(provider)[0]?.id
}

export function getApiKey(id: string | undefined): ApiKeyPoolEntry | undefined {
    if (!id) return undefined
    return getDatabase().apiKeyPool?.[id]
}

export function addApiKey(input: { name: string; key: string; provider?: string }): ApiKeyPoolEntry {
    const db = getDatabase()
    const pool = db.apiKeyPool ?? {}
    const now = Date.now()
    const maxOrder = Object.values(pool).reduce((max, entry) => {
        return typeof entry.order === 'number' && Number.isFinite(entry.order)
            ? Math.max(max, entry.order)
            : max
    }, -1)
    const entry: ApiKeyPoolEntry = {
        id: createEntityId(),
        name: input.name,
        provider: normalizeApiKeyProvider(input.provider),
        key: input.key,
        order: maxOrder + 1,
        createdAt: now,
        updatedAt: now,
    }
    db.apiKeyPool = { ...pool, [entry.id]: entry }
    return entry
}

export function updateApiKey(
    id: string,
    patch: Partial<Pick<ApiKeyPoolEntry, 'name' | 'key' | 'provider'>>,
): void {
    const db = getDatabase()
    const cur = db.apiKeyPool?.[id]
    if (!cur) return
    const normalizedPatch = patch.provider === undefined
        ? patch
        : { ...patch, provider: normalizeApiKeyProvider(patch.provider) }
    const next: ApiKeyPoolEntry = { ...cur, ...normalizedPatch, updatedAt: Date.now() }
    db.apiKeyPool = { ...(db.apiKeyPool ?? {}), [id]: next }
}

export function removeApiKey(id: string): void {
    const db = getDatabase()
    if (!db.apiKeyPool?.[id]) return
    const next = { ...db.apiKeyPool }
    delete next[id]
    db.apiKeyPool = next
}

export function reorderApiKeys(ids: string[]): void {
    const db = getDatabase()
    const pool = db.apiKeyPool
    if (!pool) return

    const next: Record<string, ApiKeyPoolEntry> = { ...pool }
    ids.forEach((id, index) => {
        const entry = next[id]
        if (!entry) return
        next[id] = { ...entry, order: index }
    })
    db.apiKeyPool = next
}

export function sortApiKeys(entries: ApiKeyPoolEntry[]): ApiKeyPoolEntry[] {
    return [...entries].sort((a, b) => {
        const ao = typeof a.order === 'number' && Number.isFinite(a.order) ? a.order : Number.POSITIVE_INFINITY
        const bo = typeof b.order === 'number' && Number.isFinite(b.order) ? b.order : Number.POSITIVE_INFINITY
        if (ao !== bo) return ao - bo
        if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt
        return a.id.localeCompare(b.id)
    })
}
