import { afterEach, expect, test, vi } from 'vitest'
import fs, { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Vips from 'wasm-vips'
import { createInlayService } from './inlay.js'
import { decodeInlayAsset } from '../src/ts/storage/inlayTransport'

const image = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l7sAAAAASUVORK5CYII=',
  'base64',
)

function createInlineCompressionService(options: Record<string, unknown>) {
  let service: any
  service = createInlayService({
    ...options,
    createCompressionPool: (count: number) => ({
      encoders: Array.from(
        { length: Math.min(2, count) },
        () => (buffer: Buffer, settings: any) => service.encodeInlayImageBuffer(buffer, settings),
      ),
      close: async () => {},
    }),
  })
  return service
}

let directory: string
afterEach(async () => {
  if (directory) await rm(directory, { recursive: true, force: true })
})

test('preserves unified metadata through partial updates, media replacement and compression', async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'inlay-unified-info-'))
  const service = createInlineCompressionService({
    inlayDir: directory,
    getVips: () => Vips(),
    getMimeFromExt: () => 'image/png',
  })
  const meta = {
    createdAt: 1,
    updatedAt: 2,
    charId: 'character',
    chatId: 'chat',
    imageGeneration: {
      prompt: 'synthetic portrait',
      negativePrompt: 'blur',
      seed: 123,
      preset: { tagBundleNames: ['costume'], sceneName: 'stage' },
    },
  }
  await service.writeInlayFile('image', 'png', image, { name: 'original', type: 'image', width: 20, height: 30 })
  await Promise.all([
    service.writeInlaySidecar('image', { meta }),
    service.writeInlaySidecar('image', { name: 'renamed' }),
  ])
  expect(await service.readInlaySidecar('image')).toMatchObject({ ext: 'png', name: 'renamed', meta })
  await service.writeInlayFile('image', 'png', image, { name: 'replaced', type: 'image' })
  expect(await service.readInlaySidecar('image')).toMatchObject({ width: undefined, height: undefined, meta })
  await service.compressInlays(service.normalizeInlayImageSettings({ format: 'webp', size: 'original', lossy: false }))
  expect(await service.readInlaySidecar('image')).toMatchObject({ ext: 'webp', name: 'replaced', meta })
  expect(decodeInlayAsset(await service.readInlayAssetPayload('image')).metadata.meta).toEqual(meta)
})

test('deletion queued during compression removes the image, sidecar, and cached thumbnail', async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'inlay-delete-compress-'))
  const started = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  const getVips = vi
    .fn()
    .mockImplementationOnce(() => Vips())
    .mockImplementation(async () => {
      started.resolve()
      await resume.promise
      return Vips()
    })
  const service = createInlineCompressionService({
    inlayDir: directory,
    getVips,
    getMimeFromExt: () => 'image/png',
  })
  await service.writeInlayFile('image', 'png', image, { type: 'image' })
  expect(await service.ensureThumbnail('image', 'image')).not.toBeNull()
  const compression = service.compressInlays(service.normalizeInlayImageSettings({ format: 'webp' }))
  await started.promise
  const deletion = service.deleteInlayFile('image')
  await deletion
  expect(await service.getInlayFileInfo('image')).toBeNull()
  expect(await readdir(path.join(directory, '.image-thumbnails'))).toEqual([])
  resume.resolve()
  const result = await compression
  expect(result).toMatchObject({ compressed: 0, skipped: 1 })
  expect(await service.listInlayFiles()).toEqual([])
  expect(await service.getInlayFileInfo('image')).toBeNull()
  expect(await readdir(path.join(directory, '.image-thumbnails'))).toEqual([])
  expect(await readdir(directory)).not.toContain('image.meta.json')
  expect(await service.ensureThumbnail('image', 'image')).toBeNull()
})

test.each([
  { target: 'image.png', ext: 'png' },
  { target: 'image.meta.json', ext: 'webp' },
])('a failed rename to $target preserves the original and removes staged files', async ({ target, ext }) => {
  directory = await mkdtemp(path.join(tmpdir(), 'inlay-rename-failure-'))
  const service = createInlayService({
    inlayDir: directory,
    getVips: async () => Vips(),
    getMimeFromExt: () => 'image/png',
  })
  await service.writeInlayFile('image', 'png', image, { type: 'image' })
  const original = await fs.readFile(path.join(directory, 'image.png'))
  const realRename = fs.rename.bind(fs)
  const rename = vi.spyOn(fs, 'rename').mockImplementation(async (source, destination) => {
    if (destination === path.join(directory, target)) throw new Error('Injected rename failure')
    return realRename(source, destination)
  })
  try {
    await expect(service.writeInlayFile('image', ext, Buffer.from('replacement'), { type: 'image' })).rejects.toThrow(
      'Injected rename failure',
    )
  } finally {
    rename.mockRestore()
  }
  expect(await fs.readFile(path.join(directory, 'image.png'))).toEqual(original)
  expect(JSON.parse((await service.readInlayInfoPayload('image')).toString()).ext).toBe('png')
  expect((await service.listInlayFiles()).map(({ id, ext }) => ({ id, ext }))).toEqual([{ id: 'image', ext: 'png' }])
  expect(await readdir(path.join(directory, '.staging'))).toEqual([])
})

test('leaves out unreadable and unsupported sidecars', async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'inlay-broken-info-'))
  const service = createInlineCompressionService({ inlayDir: directory })
  await fs.writeFile(service.getInlaySidecarPath('broken'), '{')
  await fs.writeFile(service.getInlaySidecarPath('other'), JSON.stringify({ type: 'unsupported' }))
  expect(await service.readInlayInfoPayload('broken')).toBeNull()
  expect(await service.readInlayInfoPayload('other')).toBeNull()
})
