import { inflateSync } from 'node:zlib'
import { getImageType } from '../src/ts/media/imageType.ts'
import { textChunks, webpChunks } from '../src/ts/media/inlayMetadata.ts'
import { pngChunks, pngTextKey } from '../src/ts/media/pngText.ts'
import { textChunk } from '../src/ts/pngChunk.ts'

const comfyKeys = ['prompt', 'workflow', 'workflow_api']
const generationKeys = new Set([
  ...comfyKeys,
  'parameters',
  'Title',
  'Description',
  'Software',
  'Source',
  'Generation time',
  'Comment',
])

// ComfyUI stores "key:JSON" in TIFF IFD0 ASCII fields, with or without an Exif prefix.
function* webpText(source) {
  for (const { kind, bytes } of webpChunks(source)) {
    if (kind !== 'EXIF') continue
    const prefixed = String.fromCharCode(...bytes.subarray(8, 14)) === 'Exif\0\0'
    const data = bytes.subarray(prefixed ? 14 : 8)
    if (data.length < 8) return
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
    const le = view.getUint16(0) === 0x4949
    if (view.getUint16(2, le) !== 42) return
    const offset = view.getUint32(4, le)
    if (offset + 2 > data.length) return
    const count = view.getUint16(offset, le)
    const seen = new Set()
    for (let i = 0; i < count; i++) {
      const pos = offset + 2 + i * 12
      if (pos + 12 > data.length) return
      if (view.getUint16(pos + 2, le) !== 2) continue
      const size = view.getUint32(pos + 4, le)
      const start = view.getUint32(pos + 8, le)
      if (size <= 4 || start + size > data.length) continue
      const value = data.subarray(start, start + size - 1)
      const colon = value.subarray(0, 16).indexOf(58)
      if (colon < 0) continue
      const key = String.fromCharCode(...value.subarray(0, colon)).toLowerCase()
      if (!comfyKeys.includes(key) || seen.has(key)) continue
      seen.add(key)
      yield { key, kind: 'tEXt', body: value.subarray(colon + 1) }
    }
    return
  }
}

function* generationText(source) {
  const type = getImageType(source)
  if (type === 'WEBP') yield* webpText(source)
  if (type !== 'PNG') return
  const fields = new Map()
  for (const { kind, bytes } of pngChunks(source)) {
    if (!textChunks.has(kind)) continue
    const key = pngTextKey(bytes.subarray(8, -4))
    if (generationKeys.has(key)) fields.set(key, { key, kind, bytes, body: bytes.subarray(9 + key.length, -4) })
  }
  yield* fields.values()
}

export function withPngText(source, encoded) {
  const text = []
  for (const chunk of generationText(source)) {
    // ComfyUI reads iTXt and tEXt but not zTXt.
    if (chunk.bytes && chunk.kind !== 'zTXt') text.push(chunk.bytes)
    else {
      const value = textValue(chunk)
      if (value) text.push(textChunk(chunk.key, value))
    }
  }
  // The signature and IHDR take the first 33 bytes.
  return text.length ? Buffer.concat([encoded.subarray(0, 33), ...text, encoded.subarray(33)]) : encoded
}

function textValue({ kind, body }) {
  if (kind === 'tEXt' || kind === 'comf') return body
  let offset = 1
  if (kind === 'iTXt') {
    const language = body.indexOf(0, 2)
    const translated = body.indexOf(0, language + 1)
    if (language < 0 || translated < 0) return
    offset = translated + 1
    if (!body[0]) return body.subarray(offset)
  }
  try {
    return inflateSync(body.subarray(offset), { maxOutputLength: 16 * 1024 * 1024 })
  } catch {
    // A bad optional text chunk must not prevent saving the image.
  }
}

// Match ComfyUI's Model (prompt), Make (workflow) and subsequent IFD0 fields.
// Write TIFF directly since JPEG-oriented EXIF encoders can truncate large workflows.
function comfyExif(source) {
  const fields = new Map()
  for (const chunk of generationText(source)) {
    const index = comfyKeys.indexOf(chunk.key)
    if (index < 0) continue
    const value = textValue(chunk)
    if (value?.length) fields.set(0x110 - index, Buffer.concat([Buffer.from(chunk.key + ':'), value, Buffer.alloc(1)]))
  }
  if (!fields.size) return
  const header = Buffer.alloc(14 + fields.size * 12)
  header.write('II*')
  header.writeUInt32LE(8, 4)
  header.writeUInt16LE(fields.size, 8)
  const parts = [header]
  let offset = header.length
  let pos = 10
  for (const [tag, value] of [...fields].sort(([a], [b]) => a - b)) {
    header.writeUInt16LE(tag, pos)
    header.writeUInt16LE(2, pos + 2)
    header.writeUInt32LE(value.length, pos + 4)
    header.writeUInt32LE(offset, pos + 8)
    parts.push(value)
    if (value.length & 1) parts.push(Buffer.alloc(1))
    offset += value.length + (value.length & 1)
    pos += 12
  }
  return Buffer.concat(parts)
}

export function withComfyWebp(source, encoded, width, height) {
  const exif = comfyExif(source)
  if (!exif) return encoded
  // libvips emits simple WebP for opaque images without a colour profile.
  const extended = encoded.toString('ascii', 12, 16) === 'VP8X'
  const header = Buffer.alloc(30)
  encoded.copy(header, 0, 0, extended ? 30 : 12)
  if (!extended) {
    header.write('VP8X', 12)
    header.writeUInt32LE(10, 16)
    header.writeUIntLE(width - 1, 24, 3)
    header.writeUIntLE(height - 1, 27, 3)
    if (encoded.toString('ascii', 12, 16) === 'VP8L') header[20] = encoded[24] & 16
  }
  header[20] |= 8
  const chunk = Buffer.alloc(8)
  chunk.write('EXIF')
  chunk.writeUInt32LE(exif.length, 4)
  const result = Buffer.concat([header, encoded.subarray(extended ? 30 : 12), chunk, exif])
  result.writeUInt32LE(result.length - 8, 4)
  return result
}
