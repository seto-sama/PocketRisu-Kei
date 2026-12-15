import { Buffer } from 'buffer'
import crc32 from 'crc/crc32'

const decoder = new TextDecoder()

export function decodePngText(bytes: Uint8Array, keys?: string[]) {
    const split = bytes.subarray(0, 70).indexOf(0)
    if (split <= 0) return null
    const key = decoder.decode(bytes.subarray(0, split))
    if (keys && !keys.includes(key)) return null
    return { key, value: decoder.decode(bytes.subarray(split + 1)) }
}

export function readPngText(data: Uint8Array, keys?: string[], options: { checkCrc?: boolean } = {}) {
    const result: Record<string, string> = Object.create(null)
    const view = new DataView(data.buffer, data.byteOffset, data.length)
    for (let pos = 8; pos + 12 <= data.length;) {
        const size = view.getUint32(pos)
        const end = pos + 8 + size
        if (end + 4 > data.length) break
        if (
            options.checkCrc &&
            view.getUint32(end) !== crc32(Buffer.from(data.buffer, data.byteOffset + pos + 4, size + 4))
        ) {
            throw new Error('crc check failed')
        }
        const kind = decoder.decode(data.subarray(pos + 4, pos + 8))
        if (kind === 'IEND') break
        if (kind === 'tEXt') {
            const entry = decodePngText(data.subarray(pos + 8, end), keys)
            if (entry) result[entry.key] = entry.value
        }
        pos = end + 4
    }
    return result
}
