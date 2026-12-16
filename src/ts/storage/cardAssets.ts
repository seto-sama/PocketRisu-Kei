import { language } from 'src/lang'
import { readImage } from '../globalApi.svelte'
import { sha256Hex } from '../hash'
import { forageStorage } from './autoStorage'
import { cardBatchBytes, cardBatchCount, isStoredCardAsset } from './charx'

function missingAssets(keys: string[], names: Map<string, string>) {
    const labels = new Set(keys.map(key => names.get(key) || key))
    return new Error(language.exportMissingAssets([...labels].join(', ')))
}

export async function inspectCardAssets(stored: string[], names: Map<string, string>, compress = false) {
    await forageStorage.Init()
    const { sizes, needsCompression } = await forageStorage.realStorage.cardAssetInfo(stored, compress)
    // An avatar added only for the cover can fall back to the default image.
    const missing = stored.filter((key, i) => sizes[i] === null && names.has(key))
    if (missing.length) throw missingAssets(missing, names)
    return { sizes: new Map(stored.map((key, i) => [key, sizes[i] ?? 0])), needsCompression }
}

// Keep the input order even when a card references the same image more than once.
export async function* readCardAssets(keys: string[], names: Map<string, string>, sizes?: Map<string, number>) {
    if (!sizes && keys.length > 1) {
        const stored = [...names.keys()].filter(isStoredCardAsset)
        if (stored.length) sizes = (await inspectCardAssets(stored, names)).sizes
    }
    for (let start = 0; start < keys.length;) {
        const pending = new Set<string>()
        let bytes = 0
        let end = start
        while (end < keys.length && end - start < cardBatchCount) {
            const key = keys[end]
            const size = pending.has(key) ? 0 : sizes?.get(key)
            if (size === undefined || bytes + size > cardBatchBytes) break
            bytes += size
            pending.add(key)
            end++
        }
        if (end === start) {
            const key = keys[start++]
            const data = await readImage(key)
            if (!data) throw missingAssets([key], names)
            yield data
            continue
        }
        const entries = await forageStorage.getItems([...pending])
        const data = new Map(entries.map(({ key, value }) => [key, value]))
        while (start < end) {
            const key = keys[start++]
            const value = data.get(key)
            if (!value) throw missingAssets([key], names)
            yield value
        }
    }
}

export class CardAssetBatch {
    private pending = new Map<string, Uint8Array>()
    private saved = new Set<string>()
    private bytes = 0

    async add(data: Uint8Array): Promise<string> {
        const key = `assets/${await sha256Hex(data)}.png`
        if (this.saved.has(key) || this.pending.has(key)) return key
        if (this.bytes + data.length > cardBatchBytes || this.pending.size >= cardBatchCount) await this.flush()
        this.pending.set(key, data)
        this.bytes += data.length
        return key
    }

    async flush() {
        if (!this.pending.size) return
        await forageStorage.Init()
        const keys = [...this.pending.keys()]
        const { sizes } = await forageStorage.realStorage.cardAssetInfo(keys)
        const entries = keys
            .map(key => ({ key, value: this.pending.get(key)! }))
            .filter(({ value }, i) => sizes[i] !== value.length)
        if (entries.length) await forageStorage.realStorage.saveCardAssets(entries)
        for (const key of keys) this.saved.add(key)
        this.pending.clear()
        this.bytes = 0
    }
}
