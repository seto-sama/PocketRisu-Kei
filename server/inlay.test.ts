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
            encoders: Array.from({ length: Math.min(2, count) }, () => (
                (buffer: Buffer, settings: any) => service.encodeInlayImageBuffer(buffer, settings)
            )),
            close: async () => {},
        }),
    })
    return service
}

let directory: string
afterEach(async () => { if (directory) await rm(directory, { recursive: true, force: true }) })

test('preserves unified metadata through partial updates, media replacement and compression', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'inlay-unified-info-'))
    const service = createInlineCompressionService({ inlayDir: directory, getVips: () => Vips(), getMimeFromExt: () => 'image/png' })
    const meta = { createdAt: 1, updatedAt: 2, charId: 'character', chatId: 'chat',
        imageGeneration: { prompt: 'synthetic portrait', negativePrompt: 'blur', seed: 123,
            preset: { tagBundleNames: ['costume'], sceneName: 'stage' } } }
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

test('shares thumbnail builds, retries failures, and cleans up a build completed during deletion', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'inlay-cache-'))
    const started = Promise.withResolvers<void>()
    const resume = Promise.withResolvers<void>()
    const getVips = vi.fn()
        .mockRejectedValueOnce(new Error('Temporary decoder initialization failure'))
        .mockImplementationOnce(() => Vips())
        .mockImplementation(async () => {
            started.resolve()
            await resume.promise
            return Vips()
        })
    const service = createInlayService({
        inlayDir: directory, getVips, getMimeFromExt: () => 'image/png',
    })
    await service.writeInlayFile('image', 'png', image, { type: 'image' })

    expect(await Promise.all(Array.from({ length: 3 }, () => service.ensureThumbnail('image', 'image'))))
        .toEqual([null, null, null])
    expect(getVips).toHaveBeenCalledTimes(1)

    const thumbnails = await Promise.all(Array.from({ length: 3 }, () => service.ensureThumbnail('image', 'image')))
    expect(thumbnails.every(thumbnail => thumbnail !== null)).toBe(true)
    const cached = await service.ensureThumbnail('image', 'image')
    expect(cached.filePath).toBe(thumbnails[0].filePath)
    expect(getVips).toHaveBeenCalledTimes(2)

    await service.writeInlayFile('image', 'png', image, { type: 'image' })
    const requests = Array.from({ length: 3 }, () => service.ensureThumbnail('image', 'image'))
    await started.promise
    const deletion = service.deleteInlayFile('image')
    resume.resolve()
    await Promise.all(requests)
    await deletion
    expect(getVips).toHaveBeenCalledTimes(3)
    expect(await readdir(path.join(directory, '.image-thumbnails'))).toEqual([])
    expect(await service.ensureThumbnail('image', 'image')).toBeNull()
})

test('deletion queued during compression removes the image, sidecar, and cached thumbnail', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'inlay-delete-compress-'))
    const started = Promise.withResolvers<void>()
    const resume = Promise.withResolvers<void>()
    const getVips = vi.fn()
        .mockImplementationOnce(() => Vips())
        .mockImplementation(async () => {
            started.resolve()
            await resume.promise
            return Vips()
        })
    const service = createInlineCompressionService({
        inlayDir: directory, getVips, getMimeFromExt: () => 'image/png',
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

test('rejects a duplicate compression job and accepts a new one after completion', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'inlay-compress-formats-'))
    const firstStarted = Promise.withResolvers<void>()
    const resumeFirst = Promise.withResolvers<void>()
    const getVips = vi.fn().mockImplementation(async () => {
        if (getVips.mock.calls.length === 1) {
            firstStarted.resolve()
            await resumeFirst.promise
        }
        return Vips()
    })
    const service = createInlineCompressionService({
        inlayDir: directory, getVips, getMimeFromExt: () => 'image/png',
    })
    await service.writeInlayFile('image', 'png', image, { type: 'image' })

    const toWebp = service.compressInlays(service.normalizeInlayImageSettings({ format: 'webp' }))
    await firstStarted.promise
    await expect(service.compressInlays(service.normalizeInlayImageSettings({ format: 'png' })))
        .rejects.toThrow('already running')
    resumeFirst.resolve()
    const webpResult = await toWebp
    const pngResult = await service.compressInlays(service.normalizeInlayImageSettings({ format: 'png' }))

    expect(webpResult.compressed).toBe(1)
    expect(pngResult.compressed).toBe(1)
    const files = await service.listInlayFiles()
    expect(files.map(({ id, ext }) => ({ id, ext }))).toEqual([{ id: 'image', ext: 'png' }])
    const sidecar = JSON.parse((await service.readInlayInfoPayload('image')).toString())
    expect(sidecar.ext).toBe('png')
    expect(await readdir(directory)).not.toContain('image.webp')
})

test('compresses the initial snapshot in parallel while allowing new uploads', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'inlay-compress-parallel-'))
    const bothStarted = Promise.withResolvers<void>()
    const resume = Promise.withResolvers<void>()
    const started: string[] = []
    const service = createInlayService({
        inlayDir: directory,
        getVips: async () => Vips(),
        getMimeFromExt: () => 'image/png',
        createCompressionPool: count => ({
            encoders: Array.from({ length: Math.min(2, count) }, () => async (buffer, settings) => {
                started.push(buffer.toString())
                if (started.length === 2) bothStarted.resolve()
                await resume.promise
                return {
                    buffer: Buffer.from(`compressed ${buffer.toString()}`),
                    ext: settings.format,
                    width: 1,
                    height: 1,
                }
            }),
            close: async () => {},
        }),
    })
    for (const id of ['first', 'second', 'third']) {
        await service.writeInlayFile(id, 'png', Buffer.from(id), { type: 'image' })
    }

    const compression = service.compressInlays(service.normalizeInlayImageSettings({ format: 'webp' }))
    await bothStarted.promise
    expect(started).toHaveLength(2)
    expect(service.getCompressionStatus()).toMatchObject({ running: true, total: 3 })
    await service.writeInlayFile('uploaded', 'png', Buffer.from('uploaded'), { type: 'image' })
    expect(await service.getInlayFileInfo('uploaded')).not.toBeNull()
    resume.resolve()
    expect(await compression).toMatchObject({ total: 3, compressed: 3, skipped: 0 })
    expect(service.getCompressionStatus()).toMatchObject({ running: false, total: 3, compressed: 3, skipped: 0 })
    expect(Object.fromEntries((await service.listInlayFiles()).map(({ id, ext }) => [id, ext])))
        .toEqual({ first: 'webp', second: 'webp', third: 'webp', uploaded: 'png' })
})

test.each([
    { target: 'image.png', ext: 'png' },
    { target: 'image.meta.json', ext: 'webp' },
])('a failed rename to $target preserves the original and removes staged files', async ({ target, ext }) => {
    directory = await mkdtemp(path.join(tmpdir(), 'inlay-rename-failure-'))
    const service = createInlayService({
        inlayDir: directory, getVips: async () => Vips(), getMimeFromExt: () => 'image/png',
    })
    await service.writeInlayFile('image', 'png', image, { type: 'image' })
    const original = await fs.readFile(path.join(directory, 'image.png'))
    const realRename = fs.rename.bind(fs)
    const rename = vi.spyOn(fs, 'rename').mockImplementation(async (source, destination) => {
        if (destination === path.join(directory, target)) throw new Error('Injected rename failure')
        return realRename(source, destination)
    })
    try {
        await expect(service.writeInlayFile('image', ext, Buffer.from('replacement'), { type: 'image' }))
            .rejects.toThrow('Injected rename failure')
    } finally {
        rename.mockRestore()
    }

    expect(await fs.readFile(path.join(directory, 'image.png'))).toEqual(original)
    expect(JSON.parse((await service.readInlayInfoPayload('image')).toString()).ext).toBe('png')
    expect((await service.listInlayFiles()).map(({ id, ext }) => ({ id, ext })))
        .toEqual([{ id: 'image', ext: 'png' }])
    expect(await readdir(path.join(directory, '.staging'))).toEqual([])
})

test('hides unsupported file-backed assets', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'inlay-media-types-'))
    const service = createInlayService({
        inlayDir: directory,
        getVips: async () => Vips(),
        getMimeFromExt: ext => ext === 'png' ? 'image/png' : 'application/json',
    })
    const image = Buffer.from('image-bytes')
    await service.writeInlayFile('file-signature', 'json', Buffer.from('opaque signature'), { type: 'signature' })
    await service.writeInlayFile('supported-image', 'png', image, { type: 'image' })

    expect((await service.listInlayFiles()).map(entry => entry.id)).toEqual(['supported-image'])
    expect(await service.getInlayFileInfo('file-signature')).toBeNull()
    expect(await service.readInlayAssetPayload('file-signature')).toBeNull()
    expect(await service.readInlayInfoPayload('file-signature')).toBeNull()

    const payload = await service.readInlayAssetPayload('supported-image')
    expect(payload).not.toBeNull()
    expect(decodeInlayAsset(payload).bytes).toEqual(image)
    expect(JSON.parse((await service.readInlayInfoPayload('supported-image')).toString()).type)
        .toBe('image')

    await service.deleteInlayFile('file-signature')
    const remaining = await readdir(directory)
    expect(remaining).not.toContain('file-signature.json')
    expect(remaining).not.toContain('file-signature.meta.json')
})
