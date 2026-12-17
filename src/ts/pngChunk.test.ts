import { Buffer } from 'node:buffer'
import { crc32 } from 'node:zlib'
import { expect, it } from 'vitest'
import { pngChunks, readPngText } from './media/pngText'
import { PngStreamWriter, readCardPng, writePngText } from './pngChunk'

async function writeCard(image: Uint8Array, fields: Record<string, string>) {
  const parts: Uint8Array[] = []
  const writer = new PngStreamWriter(image, {
    write(part) {
      parts.push(part)
    },
    close() {},
  })
  await writer.init()
  for (const [key, value] of Object.entries(fields)) await writer.write(key, value)
  await writer.end()
  return Buffer.concat(parts)
}

it('replaces character data without damaging unrelated text and reads across stream boundaries', async () => {
  const image = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  )
  const source = await writeCard(image, { Comment: 'synthetic', chara: 'old', ccv3: 'old' })
  const png = await writeCard(source, { ccv3: '새 카드' })
  for (const { bytes } of pngChunks(png)) {
    expect(Buffer.from(bytes).readUInt32BE(bytes.length - 4)).toBe(crc32(bytes.subarray(4, -4)))
  }
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of png) controller.enqueue(Uint8Array.of(byte))
      controller.close()
    },
  })
  const entries = []
  for await (const entry of readCardPng(stream)) entries.push(entry)
  expect(entries).toEqual([{ key: 'Comment', value: 'synthetic' }, { key: 'ccv3', value: '새 카드' }, image])
  expect(readPngText(writePngText(png, 'persona', 'new'))).toEqual({ persona: 'new' })
  expect(stream.locked).toBe(false)
})
