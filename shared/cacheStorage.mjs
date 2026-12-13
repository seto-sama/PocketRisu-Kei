export const cacheBatchSize = 200
export const llmTranslateCachePrefix = 'cache/llm-translate/'

export function hashedStorageKey(prefix, digest) {
    return `${prefix}${digest}.json`
}

/**
 * @template T
 * @param {T[]} items
 */
export function* cacheBatches(items) {
    for (let offset = 0; offset < items.length; offset += cacheBatchSize) {
        const batch = items.slice(offset, offset + cacheBatchSize)
        yield { batch, processed: offset + batch.length }
    }
}
