import { expect, test } from 'vitest'
import Vips from 'wasm-vips'
import { pngTextEntries } from '../src/ts/media/pngText.ts'
import { imageForModel } from '../src/ts/media/inlayMetadata.ts'
import { textChunk } from '../src/ts/pngChunk.ts'
import { createInlayImageCodec } from './inlayImageCodec.js'

const { encodeInlayImageBuffer, encodeThumbnail, normalizeInlayImageSettings } = createInlayImageCodec(() => Vips())

test('encodes image thumbnails as WebP and rejects non-image content', async () => {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l7sAAAAASUVORK5CYII=',
    'base64',
  )
  const thumbnail = await encodeThumbnail(png)
  expect(thumbnail.ext).toBe('webp')
  expect(thumbnail.buffer.subarray(8, 12).toString()).toBe('WEBP')

  // Character JPEGs append a charx archive after the image data.
  const characterJpeg = Buffer.concat([
    Buffer.from(
      '/9j/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/wAALCAABAAEBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/APP6/9k=',
      'base64',
    ),
    Buffer.from('504b0506000000000000000000000000000000000000', 'hex'),
  ])
  expect((await encodeThumbnail(characterJpeg)).ext).toBe('webp')
  const svg = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>',
  )
  expect(() => encodeThumbnail(svg)).toThrow('Unsupported thumbnail image')
})

test('keeps ComfyUI data across resizing and WebP recompression, including workflows larger than 64 KiB', async () => {
  const vips = await Vips()
  const large = vips.Image.black(1100, 1100)
  const png = large.writeToBuffer('.png')
  large.delete()
  const prompt = JSON.stringify({ 1: { class_type: 'SaveImage', inputs: {} } })
  const workflow = JSON.stringify({ nodes: [{ title: '그림'.repeat(12000) }] })
  let source = Buffer.concat([
    png.subarray(0, 33),
    textChunk('workflow', workflow),
    textChunk('prompt', prompt),
    textChunk('Author', 'excluded'),
    png.subarray(33),
  ])
  const thumbnail = await encodeThumbnail(source)
  expect(thumbnail.buffer.includes('SaveImage')).toBe(false)
  for (const [format, lossy] of [
    ['png', false],
    ['webp', true],
    ['webp', false],
    ['png', false],
  ] as const) {
    const settings = normalizeInlayImageSettings({ size: '1k', format, lossy })
    const { buffer, width } = await encodeInlayImageBuffer(source, settings)
    expect(width).toBe(1024)
    expect(buffer.includes('excluded')).toBe(false)
    if (format === 'png') {
      const entries = [...pngTextEntries(buffer)]
      expect(entries).toHaveLength(2)
      expect(Object.fromEntries(entries.map(({ key, value }) => [key, value]))).toEqual({ prompt, workflow })
    } else {
      expect(buffer.includes('prompt:' + prompt)).toBe(true)
      expect(buffer.includes('workflow:' + workflow)).toBe(true)
    }
    const stripped = imageForModel(buffer)
    expect(Buffer.from(stripped).includes('SaveImage')).toBe(false)
    const image = vips.Image.newFromBuffer(stripped)
    expect(image.width).toBe(1024)
    image.delete()
    source = buffer
  }
})
