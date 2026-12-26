import { beforeEach, describe, expect, test, vi } from 'vitest'
import { getInlayMeta, setInlayMeta } from './inlayMeta'
import { getInlayInfo, getInlayInfosBatch } from './inlayInfo'

const { storage } = vi.hoisted(() => ({
  storage: new Map<string, Uint8Array>(),
}))

vi.mock('src/ts/storage/database.svelte', () => ({
  getCurrentCharacter: () => null,
}))

vi.mock('src/ts/storage/nodeStorage', () => ({
  NodeStorage: class {
    async setItem(key: string, value: Uint8Array) {
      storage.set(key, value)
    }
    async getItem(key: string) {
      return storage.get(key) ?? null
    }
    async getItems(keys: string[]) {
      return keys.filter(key => storage.has(key)).map(key => ({ key, value: storage.get(key)! }))
    }
  },
}))

beforeEach(() => {
  storage.clear()
})

describe('inlay image generation metadata', () => {
  test('decodes the same legacy fields in single and batch reads and skips malformed neighbors', async () => {
    const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))
    storage.set('inlay_info/clip', encode({ ext: '.MP4', type: 'video', meta: { createdAt: 5, chatId: 9 } }))
    storage.set('inlay_info/bad', encode({ type: 'unsupported' }))
    storage.set('inlay_info/broken', new Uint8Array([123]))
    const clip = await getInlayInfo('clip')
    expect(clip).toMatchObject({ name: 'clip', ext: 'mp4', type: 'video', meta: { createdAt: 5, updatedAt: 5 } })
    expect(clip.meta.chatId).toBeUndefined()
    expect(await getInlayInfosBatch(['bad', 'broken', 'clip'])).toEqual({ clip })
    expect(await getInlayInfo('bad')).toBeNull()
  })

  test('preserves generation seed and hidden preset metadata in single and batch reads', async () => {
    const meta = {
      createdAt: 1,
      updatedAt: 2,
      imageGeneration: {
        prompt: 'positive',
        negativePrompt: 'negative',
        seed: 4_294_967_295,
        preset: { tagBundleNames: ['Miku', 'Stage Outfit'], sceneName: 'smile' },
      },
    }
    await setInlayMeta('seeded', meta)
    expect(await getInlayMeta('seeded')).toMatchObject(meta)
    expect(await getInlayInfosBatch(['seeded'])).toMatchObject({ seeded: { meta } })
  })
})
