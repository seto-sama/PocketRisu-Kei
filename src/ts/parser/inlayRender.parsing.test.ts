// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Database, character } from '../storage/database.svelte'
import { getInlayInfosBatch } from '../process/files/inlays'

const storeMocks = vi.hoisted(() => ({
  DBState: {
    db: {
      hideAllImages: false,
      preloadChatImages: true,
    } as Database,
  },
}))

vi.mock(import('../storage/database.svelte'), () => ({
  pocketKeiVer: 'test',
  getCurrentCharacter: () => null as unknown as character,
  getDatabase: () => storeMocks.DBState.db,
}))

vi.mock(import('../globalApi.svelte'), () => ({
  aiWatermarkingLawApplies: () => false,
  getFileSrc: () => Promise.resolve(''),
}))

vi.mock(import('../stores.svelte'), () => ({
  DBState: storeMocks.DBState,
  selIdState: { selId: 0 },
}))

vi.mock(import('../process/files/inlays'), () => ({
  getInlayAssetUrl: (id: string) => `/test-inlay/${id}`,
  getInlayInfosBatch: vi.fn(async () => ({})),
}))

import {
  parseInlayAssets,
  preloadInlayAssets,
  preloadInlayAssetsWhenNear,
  resolveInlayPlaceholders,
} from './inlayRender'
import { preloadRenderedChatImages } from './chatImagePreload'

function stubLoadingImage(failedUrls: readonly string[] = []) {
  const requestedUrls: string[] = []
  vi.stubGlobal(
    'Image',
    class {
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(value: string) {
        requestedUrls.push(value)
        queueMicrotask(() => (failedUrls.includes(value) ? this.onerror?.() : this.onload?.()))
      }
      removeAttribute() {}
    },
  )
  return requestedUrls
}

describe('inlay parsing', () => {
  afterEach(() => {
    vi.mocked(getInlayInfosBatch).mockReset().mockResolvedValue({})
    storeMocks.DBState.db.hideAllImages = false
    storeMocks.DBState.db.preloadChatImages = false
    void preloadRenderedChatImages('')
    storeMocks.DBState.db.preloadChatImages = true
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it.each(['preloaded', 'lazy'])(
    'reserves image dimensions on the %s path and reuses the metadata cache',
    async mode => {
      vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(false)
      const id = `dimensions-${mode}`
      const token = `{{inlay::${id}}}`
      vi.mocked(getInlayInfosBatch).mockResolvedValue({
        [id]: { type: 'image', width: 1200, height: 800, ext: 'png', name: id },
      })
      stubLoadingImage()
      vi.stubGlobal(
        'IntersectionObserver',
        class {
          callback: IntersectionObserverCallback
          constructor(callback: IntersectionObserverCallback) {
            this.callback = callback
          }
          observe(target: Element) {
            queueMicrotask(() =>
              this.callback(
                [{ target, isIntersecting: true } as IntersectionObserverEntry],
                this as unknown as IntersectionObserver,
              ),
            )
          }
          unobserve() {}
          disconnect() {}
        },
      )
      if (mode === 'preloaded') await preloadInlayAssets(token)
      else storeMocks.DBState.db.preloadChatImages = false
      const root = document.createElement('div')
      root.innerHTML = parseInlayAssets(token)
      const cleanup = resolveInlayPlaceholders(root)
      try {
        await expect.poll(() => root.querySelector('img')).not.toBeNull()
        const img = root.querySelector('img')!
        expect(img.getAttribute('width')).toBe('1200')
        expect(img.getAttribute('height')).toBe('800')
        expect(img.getAttribute('style')).toContain('aspect-ratio: 1200 / 800')
        storeMocks.DBState.db.preloadChatImages = true
        await preloadInlayAssets(token)
        const cachedRoot = document.createElement('div')
        cachedRoot.innerHTML = parseInlayAssets(token)
        expect(cachedRoot.querySelector('img')?.getAttribute('height')).toBe('800')
        expect(getInlayInfosBatch).toHaveBeenCalledTimes(1)
      } finally {
        cleanup()
      }
    },
  )

  it('warms resolved image assets, including raw assets used in img src', async () => {
    const requestedUrls = stubLoadingImage()
    await preloadRenderedChatImages(`
            <img src="resolved-raw-asset.webp">
            <div style="background-image: url('resolved-background.png')"></div>
            <video poster="resolved-poster.jpg"></video>
        `)
    expect(requestedUrls.toSorted()).toEqual([
      'resolved-background.png',
      'resolved-poster.jpg',
      'resolved-raw-asset.webp',
    ])
  })

  it('keeps ten recent images across DOM cleanup and serializes explicit decodes', async () => {
    const requestedUrls: string[] = []
    let removedSources = 0
    let activeDecodes = 0
    let maxActiveDecodes = 0
    let completedDecodes = 0
    vi.stubGlobal(
      'Image',
      class {
        onload: (() => void) | null = null
        onerror: (() => void) | null = null
        set src(value: string) {
          requestedUrls.push(value)
          queueMicrotask(() => this.onload?.())
        }
        removeAttribute(name: string) {
          if (name === 'src') removedSources += 1
        }
        async decode() {
          activeDecodes += 1
          maxActiveDecodes = Math.max(maxActiveDecodes, activeDecodes)
          await new Promise<void>(resolve => queueMicrotask(resolve))
          activeDecodes -= 1
          completedDecodes += 1
        }
      },
    )
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor() {
          throw new Error('a visible new message should retain swipes immediately')
        }
      },
    )
    const chatRoot = {
      clientHeight: 800,
      getBoundingClientRect: () => ({ top: 0, bottom: 800 }),
    }
    const messageRoot = {
      closest: () => chatRoot,
      getBoundingClientRect: () => ({ top: 700, bottom: 760 }),
    } as unknown as HTMLElement
    const cleanup = preloadInlayAssetsWhenNear(
      messageRoot,
      Array.from({ length: 11 }, (_, i) => `{{inlayed::retained-${i + 1}}}`),
    )
    await expect.poll(() => completedDecodes).toBe(11)
    expect(requestedUrls).toHaveLength(11)
    expect(maxActiveDecodes).toBe(1)
    expect(removedSources).toBeGreaterThanOrEqual(1)
    cleanup()
    const cleanupAfterReturn = preloadInlayAssetsWhenNear(messageRoot, ['{{inlayed::retained-11}}'])
    await Promise.resolve()
    expect(requestedUrls).toHaveLength(11)
    cleanupAfterReturn()
  })
})
