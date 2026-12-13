import { cacheBatches, llmTranslateCachePrefix } from '../../../shared/cacheStorage.mjs'
import { makeHashedStorageKey } from './persistentKv'
import { getDatabase } from './database.svelte'
import { forageStorage } from './autoStorage'
import { createContentReferenceCollector, type ContentScanKind } from '../../../shared/contentReferences.mjs'

type InlayReferences = { scannedAt: number, totalMessages: number, refCounts: Record<string, number> }

export function scanDatabaseContent(kind: 'inlay', candidates: string[]): Promise<InlayReferences>
export function scanDatabaseContent(kind: 'translation-cache', candidates: string[]): Promise<Set<string>>
export async function scanDatabaseContent(kind: ContentScanKind, candidates: string[]) {
    await forageStorage.Init()
    const server = await forageStorage.realStorage.scanContentReferences(kind, candidates)
    const collector = createContentReferenceCollector(kind === 'translation-cache' ? 'translation' : kind)
    // Read local state after the await, including edits made while the server scanned.
    for (const character of getDatabase().characters ?? []) collector.addCharacter(character)
    const local = collector.result()
    if ('keys' in local) {
        const keys = new Set<string>(server.keys)
        for (const { batch } of cacheBatches(local.keys)) {
            const refs = await Promise.all(batch.map(text => makeHashedStorageKey(llmTranslateCachePrefix, text)))
            for (const key of refs) keys.add(key)
        }
        return keys
    }
    const refCounts: Record<string, number> = Object.assign(Object.create(null), server.refCounts)
    for (const [id, count] of Object.entries(local.refCounts)) {
        refCounts[id] = Math.max(refCounts[id] ?? 0, count)
    }
    return { scannedAt: server.scannedAt, refCounts, totalMessages: local.totalMessages }
}
