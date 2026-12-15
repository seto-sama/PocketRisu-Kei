import { getInlayAssetUrl, getInlayInfosBatch, type InlayAsset } from '../process/files/inlays'
import { getInlayIds, INLAY_ID_ATTRIBUTE, INLAY_VIEWER_ID_ATTRIBUTE, inlayTokenRegex } from '../util/inlayTokens'
import {
    CHAT_SCROLL_ROOT_SELECTOR,
    CHAT_VIEWPORT_MARGIN_MULTIPLIER,
    observeWithinChatViewport,
} from '../chatViewportObserver'
import { DBState } from '../stores.svelte'
import {
    clearRetainedImagePreloads,
    isChatImagePreloadingEnabled,
    preloadImageUrl,
    retainImageUrl,
} from './chatImagePreload'
import { imageNoticeHtml } from './imageNotice'
import { escapeHtml } from '../util/html'

type CachedInlayAsset = {
    url: string
    type: InlayAsset['type'] | 'missing'
    dimensions?: { width: number; height: number }
}

const INLAY_MEDIA_MIME_TYPES = { video: 'video/mp4', audio: 'audio/mpeg' } as const

const blobUrlCache = new Map<string, CachedInlayAsset>()

function inlayContentHtml(id: string, cached: CachedInlayAsset, hideImages: boolean): string {
    const { url, type } = cached
    if (hideImages && (type === 'image' || type === 'missing')) return imageNoticeHtml('hidden')
    switch (type) {
        case 'missing':
            return imageNoticeHtml('missingInlay', id)
        case 'image': {
            const dimensions = cached.dimensions
            // Width and height alone left an unloaded lazy image 0 tall in Firefox.
            const sizeAttributes = dimensions
                ? ` width="${dimensions.width}" height="${dimensions.height}" style="aspect-ratio: ${dimensions.width} / ${dimensions.height}"`
                : ''
            return `<img src="${url}"${sizeAttributes} loading="lazy" role="button" tabindex="0"/>`
        }
        case 'video':
        case 'audio':
            return `<${type} controls><source src="${url}" type="${INLAY_MEDIA_MIME_TYPES[type]}"></${type}>`
    }
}

function createInlayContent(id: string, cached: CachedInlayAsset): DocumentFragment {
    const template = document.createElement('template')
    template.innerHTML = inlayContentHtml(id, cached, DBState.db.hideAllImages)
    return template.content
}

// Before a closing tag, a blank line would split the parent into a stray paragraph.
const closingTagAhead = /[ \t]*<\//y

export function parseInlayAssets(data: string, hideImages = !!DBState.db?.hideAllImages) {
    return data.replace(inlayTokenRegex, (inlay: string, _kind: string, id: string, offset: number, source: string) => {
        const escapedId = escapeHtml(id)
        const prefix = `<div class="risu-inlay-image" ${INLAY_VIEWER_ID_ATTRIBUTE}="${escapedId}">`
        closingTagAhead.lastIndex = offset + inlay.length
        const postfix = closingTagAhead.test(source) ? '</div>' : '</div>\n\n'

        const cached = blobUrlCache.get(id)
        if (!cached) {
            // Keep a minimal box for IntersectionObserver without flashing a loading surface.
            return `${prefix}<div ${INLAY_ID_ATTRIBUTE}="${escapedId}" class="risu-inlay-placeholder"></div>${postfix}`
        }

        return `${prefix}${inlayContentHtml(id, cached, hideImages)}${postfix}`
    })
}

const resolveQueue: { el: HTMLElement; id: string }[] = []
let isResolvingPlaceholders = false

function fillInlayPlaceholder(el: HTMLElement, id: string, content: Node) {
    if (el.getAttribute(INLAY_ID_ATTRIBUTE) !== id) return
    el.removeAttribute(INLAY_ID_ATTRIBUTE)
    el.classList.remove('risu-inlay-placeholder', 'x-risu-risu-inlay-placeholder')
    el.replaceChildren(content)
}

// Legacy inlays lack type info, so an image that fails to load may really be video or audio.
async function classifyFailedInlayImage(id: string, url: string): Promise<'missing' | 'video' | 'audio'> {
    let type: 'missing' | 'video' | 'audio' = 'missing'
    try {
        const contentType = (await fetch(url, { method: 'HEAD' })).headers.get('content-type') || ''
        if (contentType.startsWith('video/')) type = 'video'
        else if (contentType.startsWith('audio/')) type = 'audio'
    } catch {}
    blobUrlCache.set(id, { url, type })
    return type
}

async function replaceFailedInlayImage(img: HTMLImageElement, id: string, url: string) {
    if (!img.parentNode) return
    const type = await classifyFailedInlayImage(id, url)
    img.replaceWith(createInlayContent(id, { url, type }))
}

function observeInlayImageFailure(img: HTMLImageElement, id: string, url: string): () => void {
    let handled = false
    const handleError = () => {
        if (handled) return
        handled = true
        void replaceFailedInlayImage(img, id, url)
    }
    img.addEventListener('error', handleError, { once: true })
    if (img.complete && img.naturalWidth === 0) queueMicrotask(handleError)
    return () => img.removeEventListener('error', handleError)
}

async function processInlayQueue() {
    if (isResolvingPlaceholders || resolveQueue.length === 0) return
    isResolvingPlaceholders = true

    while (resolveQueue.length > 0) {
        const batch = resolveQueue.splice(0, 20)

        await ensureInlayAssetsCached(batch.map(({ id }) => id))

        for (const { el, id } of batch) {
            if (!el.parentNode || el.getAttribute(INLAY_ID_ATTRIBUTE) !== id) continue

            const cached = blobUrlCache.get(id)!
            const content = createInlayContent(id, cached)
            const img = content.querySelector('img')
            if (img) {
                img.decoding = 'async'
                img.style.animation = 'risu-fade-in calc(0.3s * var(--risu-animation-duration-multiplier)) ease-out'
            }
            fillInlayPlaceholder(el, id, content)
            if (img) observeInlayImageFailure(img, id, cached.url)
        }
    }

    isResolvingPlaceholders = false
}

async function ensureInlayAssetsCached(ids: readonly string[]): Promise<void> {
    const unknownIds = [...new Set(ids)].filter(id => !blobUrlCache.has(id))
    if (unknownIds.length === 0) return
    const infos = await getInlayInfosBatch(unknownIds)
    for (const id of unknownIds) {
        const info = infos[id]
        const width = info?.width ?? 0
        const height = info?.height ?? 0
        const dimensions =
            info?.type === 'image' &&
            Number.isSafeInteger(width) &&
            width > 0 &&
            Number.isSafeInteger(height) &&
            height > 0
                ? { width, height }
                : undefined
        blobUrlCache.set(id, {
            url: getInlayAssetUrl(id),
            type: info?.type ?? 'image',
            dimensions,
        })
    }
}

async function loadInlayImages(ids: readonly string[], load: (url: string) => Promise<boolean>): Promise<void> {
    if (!isChatImagePreloadingEnabled()) return
    await ensureInlayAssetsCached(ids)
    // The setting can change while the metadata request is in flight.
    if (!isChatImagePreloadingEnabled()) return
    await Promise.all(
        ids.map(async id => {
            const cached = blobUrlCache.get(id)!
            if (cached.type === 'image' && (await load(cached.url))) await classifyFailedInlayImage(id, cached.url)
        }),
    )
}

export function resolveInlaySizes(data: string | readonly string[]): Promise<void> {
    return ensureInlayAssetsCached(getInlayIds(data))
}

export function preloadInlayAssets(
    data: string | readonly string[],
    maxAssets = Number.POSITIVE_INFINITY,
): Promise<void> {
    const limit = Number.isFinite(maxAssets) ? Math.max(0, Math.floor(maxAssets)) : Number.POSITIVE_INFINITY
    return loadInlayImages(getInlayIds(data).slice(0, limit), preloadImageUrl)
}

function isWithinInlayPreloadRange(root: HTMLElement): boolean {
    const chatRoot = root.closest(CHAT_SCROLL_ROOT_SELECTOR) as HTMLElement | null
    const targetRect = root.getBoundingClientRect()
    const viewportRect = chatRoot?.getBoundingClientRect()
    const viewportHeight = Math.max(1, chatRoot?.clientHeight ?? globalThis.innerHeight ?? 1)
    const viewportTop = viewportRect?.top ?? 0
    const viewportBottom = viewportRect?.bottom ?? globalThis.innerHeight ?? viewportHeight
    const margin = viewportHeight * CHAT_VIEWPORT_MARGIN_MULTIPLIER
    return targetRect.bottom >= viewportTop - margin && targetRect.top <= viewportBottom + margin
}

export function preloadInlayAssetsWhenNear(root: HTMLElement, data: readonly string[]): () => void {
    if (!isChatImagePreloadingEnabled()) {
        clearRetainedImagePreloads()
        return () => {}
    }
    const ids = getInlayIds(data)
    if (ids.length === 0) return () => {}

    const retainImages = () => {
        void loadInlayImages(ids, retainImageUrl)
    }
    if (!isWithinInlayPreloadRange(root)) return observeWithinChatViewport([root], retainImages, { once: true })
    retainImages()
    return () => {}
}

export function resolveInlayPlaceholders(root: HTMLElement): () => void {
    const directImageCleanups = Array.from(
        root.querySelectorAll<HTMLImageElement>(`[${INLAY_VIEWER_ID_ATTRIBUTE}] > img`),
    ).flatMap(img => {
        const id = img.closest<HTMLElement>(`[${INLAY_VIEWER_ID_ATTRIBUTE}]`)!.getAttribute(INLAY_VIEWER_ID_ATTRIBUTE)
        const url = img.getAttribute('src')
        return id && url ? [observeInlayImageFailure(img, id, url)] : []
    })
    const placeholders = Array.from(root.querySelectorAll(`[${INLAY_ID_ATTRIBUTE}]`)) as HTMLElement[]
    const stopObserving =
        placeholders.length > 0
            ? observeWithinChatViewport(placeholders, target => {
                  const el = target as HTMLElement
                  const id = el.getAttribute(INLAY_ID_ATTRIBUTE)
                  if (!id) return
                  resolveQueue.push({ el, id })
                  void processInlayQueue()
              })
            : () => {}

    return () => {
        stopObserving()
        for (const cleanup of directImageCleanups) cleanup()
    }
}
