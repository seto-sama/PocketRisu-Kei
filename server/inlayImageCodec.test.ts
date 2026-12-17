import { expect, test } from 'vitest'
import Vips from 'wasm-vips'
import { createInlayImageCodec } from './inlayImageCodec.js'

const { encodeThumbnail } = createInlayImageCodec(() => Vips())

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
