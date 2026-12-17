const decoder = new TextDecoder()

export function pngTextKey(bytes: Uint8Array) {
  const split = bytes.subarray(0, 70).indexOf(0)
  return split > 0 ? decoder.decode(bytes.subarray(0, split)) : null
}

export function decodePngText(bytes: Uint8Array, keys?: string[]) {
  const key = pngTextKey(bytes)
  if (!key || (keys && !keys.includes(key))) return null
  return { key, value: decoder.decode(bytes.subarray(bytes.indexOf(0) + 1)) }
}

export function pngHeader(data: Uint8Array, offset = 0) {
  const size = new DataView(data.buffer, data.byteOffset + offset, 4).getUint32(0)
  return { kind: decoder.decode(data.subarray(offset + 4, offset + 8)), length: size + 12 }
}

export function* pngChunks(data: Uint8Array) {
  for (let pos = 8; pos + 12 <= data.length;) {
    const { kind, length } = pngHeader(data, pos)
    if (pos + length > data.length || kind === 'IEND') break
    yield { kind, bytes: data.subarray(pos, pos + length) }
    pos += length
  }
}

export function* pngTextEntries(data: Uint8Array, keys?: string[]) {
  for (const { kind, bytes } of pngChunks(data)) {
    if (kind !== 'tEXt') continue
    const entry = decodePngText(bytes.subarray(8, -4), keys)
    if (entry) yield entry
  }
}

export function readPngText(data: Uint8Array, keys?: string[]) {
  const result: Record<string, string> = Object.create(null)
  for (const { key, value } of pngTextEntries(data, keys)) result[key] = value
  return result
}
