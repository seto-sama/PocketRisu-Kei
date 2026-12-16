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

    it('breaks after an inlay except when a closing tag follows it on the same line', () => {
        const parsed = parseInlayAssets('Text {{inlay::a}} more\n<button>{{inlay::b}}</button><dialog></dialog>')

        expect(parsed.replace(/<div[^>]*>/g, '<div>')).toBe(
            'Text <div><div></div></div>\n\n more\n<button><div><div></div></div></button><dialog></dialog>',
        )
    })

    it('leaves missing or invalid dimensions unset', async () => {
        const sizes = [{ width: 1200 }, { width: Infinity, height: 800 }]
        const ids = sizes.map((_, index) => `invalid-dimensions-${index}`)
        vi.mocked(getInlayInfosBatch).mockResolvedValue(
            Object.fromEntries(ids.map((id, index) => [id, { type: 'image', ext: 'png', name: id, ...sizes[index] }])),
        )
        stubLoadingImage()
        const source = ids.map(id => `{{inlay::${id}}}`).join('')
        await preloadInlayAssets(source)
        const root = document.createElement('div')
        root.innerHTML = parseInlayAssets(source)
        expect(root.querySelectorAll('img')).toHaveLength(ids.length)
        expect(root.querySelector('img[width], img[height]')).toBeNull()
    })

    it('warms only the requested number of nearby assets without mounting DOM', async () => {
        const requestedUrls = stubLoadingImage()

        await preloadInlayAssets(['{{inlayed::near-1}}', '{{inlayed::near-2}}', '{{inlayed::far-3}}'], 2)

        expect(requestedUrls).toHaveLength(2)
    })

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

    it('replaces a failed directly cached inlay image with the missing-asset UI', async () => {
        stubLoadingImage()
        vi.stubGlobal(
            'fetch',
            vi.fn(
                async () =>
                    new Response('', {
                        headers: { 'content-type': 'text/plain' },
                        status: 404,
                    }),
            ),
        )
        await preloadInlayAssets('{{inlayed::missing-cached-inlay}}')

        const root = document.createElement('div')
        root.innerHTML = parseInlayAssets('{{inlayed::missing-cached-inlay}}')
        const cleanup = resolveInlayPlaceholders(root)
        root.querySelector('img')?.dispatchEvent(new Event('error'))

        await expect.poll(() => root.querySelector('[data-risu-image-notice="missingInlay"]')).not.toBeNull()
        cleanup()
    })

    it('renders an inlay that failed to preload as its fallback before mounting', async () => {
        stubLoadingImage(['/test-inlay/preload-missing', '/test-inlay/preload-video'])
        vi.stubGlobal(
            'fetch',
            vi.fn(
                async (url: string) =>
                    new Response('', {
                        headers: { 'content-type': url.endsWith('video') ? 'video/webm' : 'text/plain' },
                        status: url.endsWith('video') ? 200 : 404,
                    }),
            ),
        )
        const source = '{{inlayed::preload-missing}}{{inlayed::preload-video}}'
        await preloadInlayAssets(source)

        const root = document.createElement('div')
        root.innerHTML = parseInlayAssets(source)
        expect(root.querySelector('img')).toBeNull()
        expect(root.querySelector('[data-risu-image-notice="missingInlay"]')).not.toBeNull()
        expect(root.querySelector('video source')?.getAttribute('src')).toBe('/test-inlay/preload-video')
    })

    it('replaces rendered images that failed to preload before mounting', async () => {
        stubLoadingImage(['broken.webp'])

        const html = await preloadRenderedChatImages('<p><img src="broken.webp"><img src="ok.webp"></p>')

        const root = document.createElement('div')
        root.innerHTML = html
        expect(root.querySelector('[data-risu-image-notice="missingImage"]')).not.toBeNull()
        expect(Array.from(root.querySelectorAll('img'), img => img.getAttribute('src'))).toEqual(['ok.webp'])
    })

    it.each([
        { hideAllImages: false, preloadChatImages: false },
        { hideAllImages: true, preloadChatImages: true },
    ])('does not warm images when preloading is unavailable: %o', async settings => {
        storeMocks.DBState.db.hideAllImages = settings.hideAllImages
        storeMocks.DBState.db.preloadChatImages = settings.preloadChatImages
        const requestedUrls = stubLoadingImage()

        await Promise.all([
            preloadInlayAssets('{{inlayed::disabled-inlay}}'),
            preloadRenderedChatImages('<img src="disabled-asset.webp">'),
        ])

        expect(requestedUrls).toEqual([])
    })
})
