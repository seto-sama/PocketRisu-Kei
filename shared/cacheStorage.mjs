export const cacheBatchSize = 200
export const cacheDeleteBatchSize = 5000
export const hypaVectorCachePrefix = 'cache/hypa-vector/'
export const llmTranslateCachePrefix = 'cache/llm-translate/'

export function hashedStorageKey(prefix, digest) {
    return `${prefix}${digest}.json`
}

/**
 * @template T
 * @param {T[]} items
 */
export function* cacheBatches(items, size = cacheBatchSize) {
    for (let offset = 0; offset < items.length; offset += size) {
        const batch = items.slice(offset, offset + size)
        yield { batch, processed: offset + batch.length }
    }
}
