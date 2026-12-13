import { cacheBatches, llmTranslateCachePrefix } from '../../../shared/cacheStorage.mjs'
import { language } from '../../lang'
import { isUsableTranslationResult } from '../process/revenant/recovery/translationRecovery'
import {
    listPersistentKeys, listPersistentKeyPage, listPersistentKeySizes, makeHashedStorageKey, readPersistentJson, readPersistentJsonBatch,
    readPersistentJsonBatches, removePersistentKey, removePersistentKeys, writePersistentJson, writePersistentJsonBatch,
} from '../storage/persistentKv'
import { scanDatabaseContent } from '../storage/scanDatabaseContent'
import { recordPatchUndo } from '../undo'

export type LLMCacheEntry = { key: string, value: string }

const llmTranslateCache = new Map<string, string>()
let llmTranslationCacheRevision = 0
// Keep cache invalidation outside Svelte's global reactive graph: a single
// translation must not reparse every visible chat message.
const llmTranslationCacheListeners = new Set<(key: string | null, value: string | null) => void>()

function notifyLLMTranslationCacheChanged(key: string | null, value: string | null) {
    llmTranslationCacheRevision += 1
    for (const listener of llmTranslationCacheListeners) {
        listener(key, value)
    }
}

export function getLLMTranslationCacheRevision(): number {
    return llmTranslationCacheRevision
}

export function subscribeLLMTranslationCache(listener: (key: string | null, value: string | null) => void) {
    llmTranslationCacheListeners.add(listener)
    return () => {
        llmTranslationCacheListeners.delete(listener)
    }
}

const inFlightLLMCacheReads = new Map<string, Promise<string | null>>()

type PendingLLMCacheRead = {
    text: string
    resolve: (value: string | null) => void
    reject: (reason: unknown) => void
}

let pendingReads: PendingLLMCacheRead[] = []

function resolveRead(request: PendingLLMCacheRead, entry?: LLMCacheEntry | null) {
    const value = entry?.key === request.text && isUsableTranslationResult(entry.value) ? entry.value : null
    if (value !== null) llmTranslateCache.set(request.text, value)
    request.resolve(value)
}

async function flushPendingReads() {
    const requests = pendingReads
    pendingReads = []
    try {
        const keys = await Promise.all(requests.map(request => translationStorageKey(request.text)))
        const entries = await readPersistentJsonBatch<LLMCacheEntry>(keys).catch(() => null)
        for (const [index, request] of requests.entries()) {
            const key = keys[index]
            if (entries) resolveRead(request, entries.get(key))
            else void readPersistentJson<LLMCacheEntry>(key).then(entry => resolveRead(request, entry)).catch(request.reject)
        }
    } catch (error) {
        for (const request of requests) request.reject(error)
    }
}

function translationStorageKey(text: string) {
    return makeHashedStorageKey(llmTranslateCachePrefix, text)
}

async function translationCacheWrite(key: string, value: string) {
    return { key: await translationStorageKey(key), value: { key, value } }
}

function validCacheEntry(key: string, value: string) {
    return !!key.trim() && isUsableTranslationResult(value)
}

async function storeLLMTranslation(key: string, value: string): Promise<boolean> {
    if (!validCacheEntry(key, value)) return false
    const entry = await translationCacheWrite(key, value)
    await writePersistentJson(entry.key, entry.value)
    llmTranslateCache.set(key, value)
    notifyLLMTranslationCacheChanged(key, value)
    return true
}

export async function clearLLMCache() {
    await removeLLMCacheStorageKeys(await listPersistentKeys(llmTranslateCachePrefix))
}

export async function getLLMCache(text: string): Promise<string | null> {
    if (!text.trim()) return null
    const cached = llmTranslateCache.get(text)
    if (cached !== undefined) return cached
    const existing = inFlightLLMCacheReads.get(text)
    if (existing) return existing
    const lookup = new Promise<string | null>((resolve, reject) => {
        pendingReads.push({ text, resolve, reject })
        if (pendingReads.length === 1) queueMicrotask(flushPendingReads)
    }).finally(() => inFlightLLMCacheReads.delete(text))
    inFlightLLMCacheReads.set(text, lookup)
    return lookup
}

export async function copyLLMCache(sourceKey: string, targetKey: string): Promise<boolean> {
    const cached = await getLLMCache(sourceKey)
    if (cached === null) return false
    return sourceKey === targetKey || await storeLLMTranslation(targetKey, cached)
}

export async function exportLLMCacheAsJSON(): Promise<Record<string, string>> {
    const entries = new Map(llmTranslateCache)
    for await (const { values } of readPersistentJsonBatches<LLMCacheEntry>(llmTranslateCachePrefix)) {
        for (const payload of values.values()) {
            if (!payload || entries.has(payload.key) || !isUsableTranslationResult(payload.value)) continue
            entries.set(payload.key, payload.value)
        }
    }
    return Object.fromEntries(entries)
}

export async function searchLLMCache(partialKey: string): Promise<LLMCacheEntry[]> {
    const results: LLMCacheEntry[] = []
    const search = { query: partialKey, field: 'key', caseSensitive: true }
    for await (const { values } of readPersistentJsonBatches<LLMCacheEntry>(llmTranslateCachePrefix, { search })) {
        for (const payload of values.values()) {
            if (payload?.key.includes(partialKey) && isUsableTranslationResult(payload.value)) results.push(payload)
        }
    }
    return results
}

export async function setLLMCache(key: string, value: string, options?: { undo?: boolean }): Promise<void> {
    const before = options?.undo ? await getLLMCache(key) : null
    if (options?.undo && before === value) return
    if (!await storeLLMTranslation(key, value)) return
    if (options?.undo) {
        recordPatchUndo({
            before,
            after: value,
            read: () => getLLMCache(key),
            write: restored => restored === null ? deleteLLMCache(key) : setLLMCache(key, restored),
            message: language.translationCacheEntrySaved,
        })
    }
}

export async function deleteLLMCache(key: string): Promise<void> {
    await removePersistentKey(await translationStorageKey(key))
    llmTranslateCache.delete(key)
    notifyLLMTranslationCacheChanged(key, null)
}

async function removeLLMCacheStorageKeys(keys: string[], onProgress?: (processed: number) => void) {
    try {
        await removePersistentKeys(keys, key => key, (_, done) => onProgress?.(done))
    } finally {
        // Storage keys are hashes. Discard the read-through cache even after a partial failure.
        llmTranslateCache.clear()
        notifyLLMTranslationCacheChanged(null, null)
    }
}

export async function importLLMCacheFromJSON(
    data: Record<string, string>,
    onProgress?: (processed: number, total: number) => void,
): Promise<{ count: number, failed: number }> {
    let count = 0
    let failed = 0
    const entries = Object.entries(data)
    onProgress?.(0, entries.length)
    for (const { batch, processed } of cacheBatches(entries)) {
        const valid = batch.filter(([key, value]) => validCacheEntry(key, value))
        failed += batch.length - valid.length
        if (valid.length) {
            try {
                const writes = await Promise.all(valid.map(([key, value]) => translationCacheWrite(key, value)))
                await writePersistentJsonBatch(writes)
                for (const [key, value] of valid) llmTranslateCache.set(key, value)
                count += valid.length
            } catch {
                failed += valid.length
            }
        }
        onProgress?.(processed, entries.length)
    }
    if (count) notifyLLMTranslationCacheChanged(null, null)
    return { count, failed }
}

export async function listLLMCacheEntries({ limit, offset, search }: { limit: number, offset: number, search: string }) {
    const page = await listPersistentKeyPage(llmTranslateCachePrefix, {
        order: 'updated-desc', limit, offset, withBytes: true,
        search: search ? { query: search } : undefined,
    })
    const payloads = await readPersistentJsonBatch<LLMCacheEntry>(page.keys)
    const entries = new Map<string, LLMCacheEntry>()
    for (const storageKey of page.keys) {
        const entry = payloads.get(storageKey)
        if (!entry || entries.has(entry.key)) continue
        entries.set(entry.key, entry)
        if (!isUsableTranslationResult(entry.value)) continue
        const previous = llmTranslateCache.get(entry.key)
        llmTranslateCache.set(entry.key, entry.value)
        if (previous !== undefined && previous !== entry.value) notifyLLMTranslationCacheChanged(entry.key, entry.value)
    }
    const nextOffset = offset + page.keys.length
    const matched = page.matched ?? page.total
    return {
        entries: [...entries.values()], total: page.total, matched, bytes: page.bytes ?? 0,
        hasMore: nextOffset < matched, nextOffset,
    }
}

export async function prepareUnusedLLMCacheCleanup(onScan: () => void) {
    const sizes = await listPersistentKeySizes(llmTranslateCachePrefix)
    const keys = [...sizes.keys()].filter(key =>
        key.startsWith(llmTranslateCachePrefix) && /^[a-f0-9]{64}\.json$/.test(key.slice(llmTranslateCachePrefix.length)))
    if (!keys.length) return null
    onScan()
    const used = await scanDatabaseContent('translation-cache', keys)
    const unused = keys.filter(key => !used.has(key))
    if (!unused.length) return null
    return {
        count: unused.length,
        bytes: unused.reduce((sum, key) => sum + sizes.get(key)!, 0),
        remove: (onProgress: (done: number) => void) => removeLLMCacheStorageKeys(unused, onProgress),
    }
}
