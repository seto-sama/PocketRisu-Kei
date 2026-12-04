import { listPersistentKeyPage, readPersistentJsonBatch, readPersistentJsonBatches } from "src/ts/storage/persistentKv";
import {
    cacheLoadedLLMEntry,
    llmTranslateCachePrefix,
    type LLMCacheEntry,
} from "src/ts/translator/translator";

function addEntry(entries: LLMCacheEntry[], seen: Set<string>, key: string, value: string) {
    if (seen.has(key)) return;
    seen.add(key);
    entries.push({ key, value });
}

export async function listLLMCacheEntries(arg?: { limit?: number, offset?: number, search?: string }): Promise<{
    entries: LLMCacheEntry[],
    total: number,
    matched: number,
    bytes: number,
    hasMore: boolean,
    nextOffset: number,
}> {
    const targetCount = Math.max(1, arg?.limit ?? 20);
    const offset = Math.max(0, arg?.offset ?? 0);
    const entries: LLMCacheEntry[] = [];
    const seen = new Set<string>();
    const page = await listPersistentKeyPage(llmTranslateCachePrefix, {
        order: 'updated-desc',
        limit: targetCount,
        offset,
        withBytes: true,
        search: arg?.search ? { query: arg.search } : undefined,
    });
    const matched = page.matched ?? page.total;
    const pageKeys = page.keys;
    const payloads = await readPersistentJsonBatch<LLMCacheEntry>(pageKeys);
    for (const storageKey of pageKeys) {
        const payload = payloads.get(storageKey);
        if (!payload) continue;
        cacheLoadedLLMEntry(payload.key, payload.value);
        addEntry(entries, seen, payload.key, payload.value);
    }

    return {
        entries,
        total: page.total,
        matched,
        bytes: page.bytes ?? 0,
        hasMore: offset + pageKeys.length < matched,
        nextOffset: offset + pageKeys.length,
    };
}

// Includes entries the translator would ignore, so cleanup can still reclaim them.
export async function collectLLMCacheKeys(onProgress?: (read: number, total: number) => void): Promise<string[]> {
    const keys = new Set<string>();
    for await (const { values, read, total } of readPersistentJsonBatches<LLMCacheEntry>(llmTranslateCachePrefix)) {
        for (const payload of values.values()) {
            if (typeof payload?.key === "string") keys.add(payload.key);
        }
        onProgress?.(read, total);
    }
    return [...keys];
}
