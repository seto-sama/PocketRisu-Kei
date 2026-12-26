import { Buffer } from 'buffer'
import crc32 from 'crc/crc32'
import { decodePngText, pngChunks, pngHeader, pngTextKey } from './media/pngText.ts'

export function textChunk(key: string, value: string | Uint8Array) {
  const prefix = Buffer.from(key + '\0')
  const size = prefix.length + (typeof value === 'string' ? Buffer.byteLength(value) : value.length)
  const bytes = Buffer.alloc(size + 12)
  bytes.writeUInt32BE(size, 0)
  bytes.write('tEXt', 4)
  bytes.set(prefix, 8)
  if (typeof value === 'string') bytes.write(value, 8 + prefix.length)
  else bytes.set(value, 8 + prefix.length)
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)) >>> 0, size + 8)
  return bytes
}

const endChunk = Buffer.from('0000000049454e44ae426082', 'hex')

function* imageParts(data: Uint8Array, preserveMetadata: boolean) {
  yield data.subarray(0, 8)
  for (const { kind, bytes } of pngChunks(data)) {
    if (kind === 'tEXt') {
      if (!preserveMetadata) continue
      const key = pngTextKey(bytes.subarray(8, -4))
      if (key === 'ccv3' || key === 'chara') continue
    }
    yield bytes
  }
}

type PngWriter = { write(data: Uint8Array): void | Promise<void>; close(): void | Promise<void> }

export class PngStreamWriter {
  private data: Uint8Array
  private writer: PngWriter
  constructor(data: Uint8Array, writer: PngWriter) {
    this.data = data
    this.writer = writer
  }
  async init() {
    for (const part of imageParts(this.data, true)) await this.writer.write(part)
  }
  async write(key: string, value: string | Uint8Array) {
    await this.writer.write(textChunk(key, value))
  }
  async end() {
    await this.writer.write(endChunk)
    await this.writer.close()
  }
}

export async function* readCardPng(data: File | Uint8Array | ReadableStream<Uint8Array>) {
  if (data instanceof Blob) {
    data = typeof data.stream === 'function' ? data.stream() : new Uint8Array(await data.arrayBuffer())
  }
  const reader = data instanceof ReadableStream ? data.getReader() : null
  let pending: Uint8Array = data instanceof Uint8Array ? data : new Uint8Array()
  async function take(length: number) {
    const parts: Uint8Array[] = []
    while (pending.length < length) {
      if (!reader) throw new Error('Incomplete PNG chunk')
      parts.push(pending)
      length -= pending.length
      const next = await reader.read()
      if (next.done) throw new Error('Incomplete PNG chunk')
      pending = next.value
    }
    const last = pending.subarray(0, length)
    pending = pending.subarray(length)
    return parts.length ? Buffer.concat([...parts, last]) : last
  }
  try {
    const image = [await take(8)]
    while (true) {
      const header = await take(8)
      const { kind, length } = pngHeader(header)
      const body = await take(length - 8)
      if (kind === 'tEXt') {
        const text = decodePngText(body.subarray(0, -4))
        if (text) yield text
      } else {
        image.push(header, body)
        if (kind === 'IEND') break
      }
    }
    yield Buffer.concat(image)
  } finally {
    reader?.releaseLock()
  }
}

export function writePngText(data: Uint8Array, key: string, value: string) {
  return Buffer.concat([...imageParts(data, false), textChunk(key, value), endChunk])
}
