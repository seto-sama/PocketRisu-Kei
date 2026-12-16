import { readPngText } from '../media/pngText.ts'
import { getImageType } from '../media/imageType.ts'

export const cardBatchBytes = 8 * 1024 * 1024
export const cardBatchCount = 64
export const maxCardAssetBytes = 50 * 1024 * 1024
export const isStoredCardAsset = (key: unknown): key is string =>
    typeof key === 'string' && /^assets\/[\w.-]+$/.test(key) && !key.endsWith('/..') && !key.endsWith('/.')

export type CharXEntry = { key: string | null; path: string; metaPath: string }

const categories: Record<string, string[]> = {
    image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'unknown'],
    audio: ['mp3', 'wav', 'ogg', 'flac'],
    video: ['mp4', 'webm', 'mov', 'avi', 'mkv'],
    model: ['mmd', 'obj'],
    ai: ['safetensors', 'cpkt', 'onnx'],
    fonts: ['otf', 'ttf', 'woff', 'woff2'],
    code: ['js', 'ts', 'lua'],
}

function component(value: string) {
    return value.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').replace(/[. ]+$/, '')
}

export function charXEntry(
    asset: { type: string; ext: string; name: string },
    key: string | null,
    used: Set<string>,
): CharXEntry {
    const type = ['emotion', 'background', 'user_icon', 'icon'].includes(asset.type) ? asset.type : 'other'
    const ext = component(asset.ext || 'unknown')
    const category = Object.keys(categories).find(name => categories[name].includes(ext)) ?? 'other'
    const name = component((asset.name || '').slice(0, 100)) || `asset_${used.size + 1}`
    let unique = name
    for (let i = 1; used.has(unique); i++) unique = `${name}_${i}`
    used.add(unique)
    return {
        key,
        path: `assets/${type}/${category}/${unique}.${ext === 'unknown' ? 'png' : ext}`,
        metaPath: `x_meta/${unique}.json`,
    }
}

// Both writers preserve PNG text from the original, before optional image conversion.
export function charXMetadata(data: Uint8Array) {
    const type = getImageType(data)
    const metadata = type === 'PNG' ? readPngText(data) : {}
    return JSON.stringify(Object.keys(metadata).length ? metadata : { type }, null, 4)
}
