// @vitest-environment happy-dom
import { Buffer } from 'buffer'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { decodeInlayAsset, encodeInlayAsset } from '../../storage/inlayTransport'
import { decodeBinaryMessage } from '../../network/binaryMessage'
import { writePngText } from '../../pngChunk'

const onePixelPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l7sAAAAASUVORK5CYII=',
  'base64',
)

let inlays!: typeof import('./inlays')

const { scanReferencesMock } = vi.hoisted(() => ({ scanReferencesMock: vi.fn() }))
const { createVideoThumbnailMock, saveVideoThumbnailMock } = vi.hoisted(() => ({
  createVideoThumbnailMock: vi.fn(),
  saveVideoThumbnailMock: vi.fn(),
}))
vi.mock('./videoThumbnail', () => ({ createVideoThumbnail: createVideoThumbnailMock }))

const { nodeStorageMap } = vi.hoisted(() => ({ nodeStorageMap: new Map<string, Uint8Array>() }))

vi.mock('src/ts/storage/nodeStorage', () => {
  class MockConflictError extends Error {
    currentEtag: string
    constructor(message: string, currentEtag: string) {
      super(message)
      this.name = 'ConflictError'
      this.currentEtag = currentEtag
    }
  }

  class MockNodeStorage {
    authChecked = true
    scanContentReferences = scanReferencesMock
    saveInlayVideoThumbnail = saveVideoThumbnailMock
    async setItem(key: string, value: Uint8Array) {
      nodeStorageMap.set(key, value)
    }
    async getItem(key: string) {
      return nodeStorageMap.get(key) ?? null
    }
    async removeItem(key: string) {
      nodeStorageMap.delete(key)
      if (key.startsWith('inlay/')) nodeStorageMap.delete(`inlay_info/${key.slice('inlay/'.length)}`)
    }
    async keys(prefix = '') {
      const ks = [...nodeStorageMap.keys()]
      return prefix ? ks.filter(k => k.startsWith(prefix)) : ks
    }
    async getItems(keys: string[]) {
      return keys
        .filter(key => nodeStorageMap.has(key))
        .map(key => ({ key, value: Buffer.from(nodeStorageMap.get(key)!) }))
    }
  }
  return {
    ConflictError: MockConflictError,
    getSyncClientId: vi.fn(() => 'test-sync-client-id'),
    NodeStorage: MockNodeStorage,
  }
})

vi.mock('src/ts/id', () => ({
  createEntityId: vi.fn(() => 'test-uuid-1234'),
}))

const { getDatabaseMock } = vi.hoisted(() => ({
  getDatabaseMock: vi.fn(),
}))

vi.mock(import('src/ts/storage/database.svelte'), () => ({
  getDatabase: getDatabaseMock,
  getCurrentCharacter: vi.fn(() => null),
  getCurrentChat: vi.fn(() => null),
}))

vi.mock(
  import('src/ts/util'),
  () =>
    ({
      asBuffer: (arr: Uint8Array) => arr,
      // Transitive store imports also require this export.
      checkPersonaBinded: () => null,
    }) as typeof import('src/ts/util'),
)

beforeEach(async () => {
  vi.clearAllMocks()
  createVideoThumbnailMock.mockReset().mockResolvedValue(null)
  saveVideoThumbnailMock.mockReset().mockResolvedValue(undefined)
  nodeStorageMap.clear()
  getDatabaseMock.mockReturnValue({
    characters: [],
    inlayImageCompression: true,
    inlayImageSize: '2k',
    inlayImageFormat: 'webp',
    inlayImageLossy: true,
    inlayImageQuality: 0.72,
  })
  vi.resetModules()
  inlays = await import('./inlays')
})

describe('getInlayAssetBlob', () => {
  test('roundtrips binary media through storage without a cached Blob', async () => {
    const bytes = new Uint8Array([0, 255, 128, 1])
    await inlays.setInlayAsset('blob-id', {
      data: new Blob([bytes], { type: 'image/png' }),
      ext: 'png',
      height: 64,
      width: 64,
      name: 'blob.png',
      type: 'image',
    })
    const wire = decodeInlayAsset(nodeStorageMap.get('inlay/blob-id')!)
    expect(wire.bytes).toEqual(bytes)
    expect(wire.metadata).toMatchObject({ mime: 'image/png', name: 'blob.png' })
    vi.resetModules()
    inlays = await import('./inlays')
    const result = await inlays.getInlayAssetBlob('blob-id')
    expect(result!.data.type).toBe('image/png')
    expect(new Uint8Array(await result!.data.arrayBuffer())).toEqual(bytes)
  })
})

describe('postInlayAsset', () => {
  test.each(['notes.txt', 'clip.mp4.exe', 'no-extension'])('rejects unsupported file name %s', async name => {
    expect(await inlays.postInlayAsset({ name, data: new Uint8Array([0x00]) })).toBeNull()
  })

  test('saves the browser-generated video thumbnail with the uploaded asset', async () => {
    const thumbnail = new Blob(['frame'], { type: 'image/png' })
    createVideoThumbnailMock.mockResolvedValueOnce(thumbnail)
    const id = await inlays.postInlayAsset({ name: 'clip.MP4', data: new Uint8Array([1, 2]) })
    expect(saveVideoThumbnailMock).toHaveBeenCalledWith(id, thumbnail)
    expect(await inlays.getInlayAssetBlob(id!)).toMatchObject({ type: 'video', name: 'clip.MP4' })
  })

  test('keeps the original video when saving its thumbnail fails', async () => {
    createVideoThumbnailMock.mockResolvedValueOnce(new Blob(['frame'], { type: 'image/png' }))
    saveVideoThumbnailMock.mockRejectedValueOnce(new Error('Network failure'))
    const id = await inlays.postInlayAsset({ name: 'clip.MP4', data: new Uint8Array([1, 2]) })
    expect(await inlays.getInlayAssetBlob(id!)).toMatchObject({ type: 'video', name: 'clip.MP4' })
  })
})

describe('writeInlayImage', () => {
  test('uploads the original image and selected conversion settings', async () => {
    const source = writePngText(onePixelPng, 'workflow', '{"nodes":[]}')
    const id = await inlays.postInlayAsset({ name: 'workflow.png', data: source })
    const { metadata, bytes } = decodeBinaryMessage(nodeStorageMap.get(`inlay/${id}`)!)
    expect(metadata).toMatchObject({
      name: 'workflow.png',
      settings: { size: '2k', format: 'webp', lossy: true, quality: 0.72 },
    })
    expect(bytes).toEqual(new Uint8Array(source))
  })

  test('requests full-size PNG and invalidates cached bytes on replacement', async () => {
    const id = 'replaced'
    getDatabaseMock.mockReturnValue({ characters: [], inlayImageCompression: false })
    await inlays.setInlayAsset(id, { name: id, ext: 'png', type: 'image', data: new Blob([onePixelPng]) })
    expect(await inlays.writeInlayImage(onePixelPng, { id })).toBe(id)
    expect(decodeBinaryMessage(nodeStorageMap.get('inlay/' + id)!).metadata.settings).toMatchObject({
      size: 'original',
      format: 'png',
    })
    const stored = writePngText(onePixelPng, 'prompt', 'sample prompt')
    nodeStorageMap.set(
      'inlay/' + id,
      encodeInlayAsset({ name: id, type: 'image', ext: 'png', mime: 'image/png' }, stored),
    )
    const forModel = await inlays.getInlayAsset(id, true)
    expect(Buffer.from(forModel.data.split(',')[1], 'base64')).toEqual(onePixelPng)
    const download = await inlays.getInlayAssetBlob(id)
    expect(Buffer.from(await download.data.arrayBuffer())).toEqual(stored)
  })
})

describe('inlay reference scan', () => {
  test('protects references in unopened chats, alternate greetings, chat variables, swipes and summaries', async () => {
    getDatabaseMock.mockReturnValue({
      characters: [
        {
          chaId: 'char',
          firstMessage: '{{inlay::greeting}}',
          alternateGreetings: ['{{inlayed::alternate}}'],
          chats: [
            { id: 'unopened', _placeholder: true, message: [] },
            { id: 'opened', message: [], scriptstate: { $portrait: '{{inlay::variable}}', $turn: 3 } },
          ],
        },
      ],
    })
    scanReferencesMock.mockResolvedValue({
      kind: 'inlay',
      scannedAt: 1,
      totalMessages: 1,
      refCounts: { used: 1, swipe: 1, summary: 1 },
    })
    expect((await inlays.scanInlayReferences(['used', 'swipe', 'summary', 'new-reference'])).refCounts).toEqual({
      greeting: 1,
      alternate: 1,
      variable: 1,
      used: 1,
      swipe: 1,
      summary: 1,
    })
    scanReferencesMock.mockResolvedValue({
      kind: 'inlay',
      scannedAt: 2,
      totalMessages: 1,
      refCounts: { 'new-reference': 1 },
    })
    expect(
      (await inlays.scanInlayReferences(['used', 'swipe', 'summary', 'new-reference'])).refCounts['new-reference'],
    ).toBe(1)
  })
  test('never classifies assets as unused after an incomplete scan', async () => {
    getDatabaseMock.mockReturnValue({
      characters: [{ chaId: 'char', chats: [{ id: 'unopened', _placeholder: true }] }],
    })
    scanReferencesMock.mockRejectedValue(new Error('offline'))
    await expect(inlays.scanInlayReferences(['used', 'swipe', 'summary', 'new-reference'])).rejects.toThrow('offline')
  })
})
