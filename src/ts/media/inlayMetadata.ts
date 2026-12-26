import { Buffer } from 'buffer'
import { getImageType } from './imageType.ts'
import { pngChunks } from './pngText.ts'

export const textChunks = new Set(['tEXt', 'iTXt', 'zTXt', 'comf'])

export function* webpChunks(data: Uint8Array) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  for (let pos = 12; pos + 8 <= data.length;) {
    const length = view.getUint32(pos + 4, true)
    const end = pos + 8 + length + (length & 1)
    if (end > data.length) break
    yield { kind: String.fromCharCode(...data.subarray(pos, pos + 4)), bytes: data.subarray(pos, end) }
    pos = end
  }
}

// Keep the workflow in storage and downloads, but leave it out of vision requests.
export function imageForModel(data: Uint8Array<ArrayBuffer>) {
  const type = getImageType(data)
  if (type !== 'PNG' && type !== 'WEBP') return data
  const parts: Uint8Array[] = []
  let start = 0
  for (const { kind, bytes } of type === 'PNG' ? pngChunks(data) : webpChunks(data)) {
    if (!textChunks.has(kind) && kind !== 'EXIF' && kind !== 'XMP ' && kind !== 'eXIf') continue
    const offset = bytes.byteOffset - data.byteOffset
    parts.push(data.subarray(start, offset))
    start = offset + bytes.length
  }
  if (!start) return data
  const result = Buffer.concat([...parts, data.subarray(start)])
  if (type === 'WEBP') {
    result.writeUInt32LE(result.length - 8, 4)
    if (result.toString('ascii', 12, 16) === 'VP8X') result[20] &= ~12
  }
  return result
}
