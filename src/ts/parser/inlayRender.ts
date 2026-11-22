import { getInlayAssetUrl, getInlayInfosBatch, type InlayAsset } from '../process/files/inlays'
import { getInlayIds, INLAY_ID_ATTRIBUTE, INLAY_VIEWER_ID_ATTRIBUTE, inlayTokenRegex } from '../util/inlayTokens'
import {
    CHAT_SCROLL_ROOT_SELECTOR,
    CHAT_VIEWPORT_MARGIN_MULTIPLIER,
    observeWithinChatViewport,
} from '../chatViewportObserver'
import { DBState } from '../stores.svelte'
import { clearRetainedImagePreloads, isChatImagePreloadingEnabled, preloadImageUrl, retainImageUrl } from './chatImagePreload'
import { createImageNotice, createMissingInlayPlaceholder, imageNoticeHtml } from './imageNotice'
import { escapeHtml } from '../util/html'

type CachedInlayAsset = {
    url: string
    type: InlayAsset['type']
    dimensions?: { width: number; height: number }
}

const blobUrlCache = new Map<string, CachedInlayAsset>()

// Before a closing tag, a blank line would split the parent into a stray paragraph.
const closingTagAhead = /[ \t]*<\//y

export function parseInlayAssets(data:string, hideImages = !!DBState.db?.hideAllImages){
    return data.replace(inlayTokenRegex, (inlay:string, _kind:string, id:string, offset:number, source:string) => {
        const escapedId = escapeHtml(id)
        const prefix = `<div class="risu-inlay-image" ${INLAY_VIEWER_ID_ATTRIBUTE}="${escapedId}">`
        closingTagAhead.lastIndex = offset + inlay.length
        const postfix = closingTagAhead.test(source) ? '</div>' : '</div>\n\n'

        const cached = blobUrlCache.get(id)
        if(!cached){
            // Keep a minimal box for IntersectionObserver without flashing a loading surface.
            return `${prefix}<div ${INLAY_ID_ATTRIBUTE}="${escapedId}" class="risu-inlay-placeholder"></div>${postfix}`
        }

        const url = cached.url
        switch(cached.type){
            case 'image': {
                if(hideImages){
                    return `${prefix}${imageNoticeHtml('hidden')}${postfix}`
                }
                const dimensions = cached.dimensions
                const sizeAttributes = dimensions ? ` width="${dimensions.width}" height="${dimensions.height}"` : ''
                return `${prefix}<img src="${url}"${sizeAttributes} role="button" tabindex="0"/>${postfix}`
            }
            case 'video':
                return `${prefix}<video controls><source src="${url}" type="video/mp4"></video>${postfix}`
            case 'audio':
                return `${prefix}<audio controls><source src="${url}" type="audio/mpeg"></audio>${postfix}`
        }
        return inlay
    })
}

const resolveQueue: { el: HTMLElement, id: string }[] = []
let isResolvingPlaceholders = false

function createInlayMedia(kind: 'video' | 'audio', url: string, mimeType: string) {
    const media = document.createElement(kind)
    media.controls = true
    const source = document.createElement('source')
    source.src = url
    source.type = mimeType
    media.appendChild(source)
    return media
}

function fillInlayPlaceholder(el: HTMLElement, id: string, content: Node) {
    if(el.getAttribute(INLAY_ID_ATTRIBUTE) !== id) return
    el.removeAttribute(INLAY_ID_ATTRIBUTE)
    el.classList.remove('risu-inlay-placeholder', 'x-risu-risu-inlay-placeholder')
    el.replaceChildren(content)
}

async function replaceFailedInlayImage(img: HTMLImageElement, id: string, url: string) {
    if (!img.parentNode) return
    try {
        const head = await fetch(url, { method: 'HEAD' })
        const contentType = head.headers.get('content-type') || ''
        const kind = contentType.startsWith('video/') ? 'video' : contentType.startsWith('audio/') ? 'audio' : null
        if (kind) {
            blobUrlCache.set(id, { url, type: kind })
            img.replaceWith(createInlayMedia(kind, url, contentType))
            return
        }
    }
    catch {}
    img.replaceWith(createMissingInlayPlaceholder(id))
}

function observeInlayImageFailure(
    img: HTMLImageElement,
    id: string,
    url: string,
): () => void {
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
            try {
                if (!el.parentNode || el.getAttribute(INLAY_ID_ATTRIBUTE) !== id) continue

                const cached = blobUrlCache.get(id)!
                const { url, type } = cached

                switch (type) {
                    case 'image':
                        if (DBState.db.hideAllImages) { fillInlayPlaceholder(el, id, createImageNotice('hidden')); break }
                        const img = document.createElement('img')
                        if (cached.dimensions) {
                            img.width = cached.dimensions.width
                            img.height = cached.dimensions.height
                        }
                        img.src = url
                        img.loading = 'lazy'
                        img.decoding = 'async'
                        img.role = 'button'
                        img.tabIndex = 0
                        img.style.animation = 'risu-fade-in 0.3s ease-out'
                        // Legacy inlays lack type info, so a failed image may really be video or audio.
                        observeInlayImageFailure(img, id, url)
                        fillInlayPlaceholder(el, id, img)
                        break
                    case 'video':
                        fillInlayPlaceholder(el, id, createInlayMedia('video', url, 'video/mp4'))
                        break
                    case 'audio':
                        fillInlayPlaceholder(el, id, createInlayMedia('audio', url, 'audio/mpeg'))
                        break
                }
            } catch (e) {
                console.error(`[Inlay] Failed to load ${id}`, e)
                if (el.parentNode) {
                    fillInlayPlaceholder(el, id, createMissingInlayPlaceholder(id))
                }
            }
        }
    }

    isResolvingPlaceholders = false
}

async function ensureInlayAssetsCached(ids: readonly string[]): Promise<void> {
    const unknownIds = [...new Set(ids)].filter(id => !blobUrlCache.has(id))
    if (unknownIds.length > 0) {
        try {
            const infos = await getInlayInfosBatch(unknownIds)
            for (const id of unknownIds) {
                const info = infos[id]
                const width = info?.width ?? 0
                const height = info?.height ?? 0
                // Intrinsic dimensions only reserve the ratio; CSS owns the displayed size.
                const dimensions = info?.type === 'image'
                    && Number.isSafeInteger(width) && width > 0
                    && Number.isSafeInteger(height) && height > 0
                    ? { width, height }
                    : undefined
                blobUrlCache.set(id, {
                    url: getInlayAssetUrl(id),
                    type: info?.type ?? 'image',
                    dimensions,
                })
            }
        } catch {
            for (const id of unknownIds) {
                blobUrlCache.set(id, { url: getInlayAssetUrl(id), type: 'image' })
            }
        }
    }
}

async function loadInlayImages(ids: readonly string[], load: (url: string) => Promise<void>): Promise<void> {
    if (!isChatImagePreloadingEnabled()) return
    await ensureInlayAssetsCached(ids)
    // The setting can change while the metadata request is in flight.
    if (!isChatImagePreloadingEnabled()) return
    await Promise.all(ids.map(id => {
        const cached = blobUrlCache.get(id)!
        return cached.type === 'image' ? load(cached.url) : undefined
    }))
}

export function preloadInlayAssets(
    data: string | readonly string[],
    maxAssets = Number.POSITIVE_INFINITY,
): Promise<void> {
    const limit = Number.isFinite(maxAssets)
        ? Math.max(0, Math.floor(maxAssets))
        : Number.POSITIVE_INFINITY
    return loadInlayImages(getInlayIds(data).slice(0, limit), preloadImageUrl)
}

function isWithinInlayPreloadRange(root: HTMLElement): boolean {
    const chatRoot = root.closest(CHAT_SCROLL_ROOT_SELECTOR) as HTMLElement | null
    const targetRect = root.getBoundingClientRect()
    const viewportRect = chatRoot?.getBoundingClientRect()
    const viewportHeight = Math.max(1, chatRoot?.clientHeight ?? globalThis.innerHeight ?? 1)
    const viewportTop = viewportRect?.top ?? 0
    const viewportBottom = viewportRect?.bottom ?? (globalThis.innerHeight ?? viewportHeight)
    const margin = viewportHeight * CHAT_VIEWPORT_MARGIN_MULTIPLIER
    return targetRect.bottom >= viewportTop - margin
        && targetRect.top <= viewportBottom + margin
}

export function preloadInlayAssetsWhenNear(
    root: HTMLElement,
    data: readonly string[],
): () => void {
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
    const stopObserving = placeholders.length > 0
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
