import { DBState } from '../stores.svelte'
import { replaceBrokenChatImage } from './imageNotice'

type CachedImagePreload = {
    promise: Promise<boolean>
    settled: boolean
}
type RetainedImagePreload = {
    image: HTMLImageElement
    promise: Promise<boolean>
    cancelLoad: () => void
}
type QueuedImageDecode = {
    image: HTMLImageElement
    resolve: () => void
    reject: () => void
}
const imagePreloadCache = new Map<string, CachedImagePreload>()
const retainedImagePreloads = new Map<string, RetainedImagePreload>()
const priorityImageDecodeQueue: QueuedImageDecode[] = []
const imageDecodeQueue: QueuedImageDecode[] = []
let imageDecodeRunning = false
const CHAT_IMAGE_PRELOAD_TIMEOUT_MS = 10_000
const IMAGE_PRELOAD_CACHE_MAX = 512
const IMAGE_DECODE_QUEUE_MAX = 10
const RETAINED_IMAGE_MAX = 10

export function isChatImagePreloadingEnabled(): boolean {
    return DBState.db.preloadChatImages !== false && !DBState.db.hideAllImages
}

function trimImagePreloadCache() {
    if (imagePreloadCache.size <= IMAGE_PRELOAD_CACHE_MAX) return
    for (const [url, entry] of imagePreloadCache) {
        if (!entry.settled) continue
        imagePreloadCache.delete(url)
        if (imagePreloadCache.size <= IMAGE_PRELOAD_CACHE_MAX) break
    }
}

async function drainImageDecodeQueue() {
    if (imageDecodeRunning) return
    imageDecodeRunning = true
    let task: QueuedImageDecode | undefined
    while ((task = priorityImageDecodeQueue.shift() ?? imageDecodeQueue.shift())) {
        try {
            const image = task.image
            await new Promise<void>((resolve, reject) => {
                const timeout = setTimeout(reject, CHAT_IMAGE_PRELOAD_TIMEOUT_MS)
                image.decode().then(() => {
                    clearTimeout(timeout)
                    resolve()
                }, () => {
                    clearTimeout(timeout)
                    reject()
                })
            })
            task.resolve()
        }
        catch {
            task.reject()
        }
    }
    imageDecodeRunning = false
}

function queueImageDecode(image: HTMLImageElement, priority: boolean): Promise<void> | null {
    if (typeof image.decode !== 'function') return null
    if (priorityImageDecodeQueue.length + imageDecodeQueue.length >= IMAGE_DECODE_QUEUE_MAX) {
        if (!priority) return null
        const displaced = imageDecodeQueue.pop()
        if (!displaced) return null
        displaced.reject()
    }
    const promise = new Promise<void>((resolve, reject) => {
        const task = { image, resolve, reject: () => reject() }
        if (priority) priorityImageDecodeQueue.push(task)
        else imageDecodeQueue.push(task)
    })
    void drainImageDecodeQueue()
    return promise
}

function cancelQueuedImageDecode(image: HTMLImageElement) {
    for (const queue of [priorityImageDecodeQueue, imageDecodeQueue]) {
        for (let index = queue.length - 1; index >= 0; index--) {
            if (queue[index].image !== image) continue
            queue.splice(index, 1)[0].reject()
        }
    }
}

function loadImageElement(
    image: HTMLImageElement,
    url: string,
    prioritizeDecode = false,
    setCancel?: (cancel: () => void) => void,
): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
        let settled = false
        const finish = (failed = false) => {
            if (settled) return
            settled = true
            clearTimeout(timeout)
            image.onload = null
            image.onerror = null
            resolve(failed)
        }
        const timeout = setTimeout(() => finish(), CHAT_IMAGE_PRELOAD_TIMEOUT_MS)
        setCancel?.(() => finish())
        image.onload = () => finish()
        image.onerror = () => finish(true)
        image.src = url
        const decode = queueImageDecode(image, prioritizeDecode)
        if (decode) void decode.then(() => finish(), () => {})
    })
}

export function preloadImageUrl(url: string): Promise<boolean> {
    const normalizedUrl = url.trim()
    if (!normalizedUrl) return Promise.resolve(false)

    const cached = imagePreloadCache.get(normalizedUrl)
    if (cached) {
        imagePreloadCache.delete(normalizedUrl)
        imagePreloadCache.set(normalizedUrl, cached)
        return cached.promise
    }

    const promise = loadImageElement(new Image(), normalizedUrl)
    const entry: CachedImagePreload = { promise, settled: false }
    imagePreloadCache.set(normalizedUrl, entry)
    void entry.promise.then(() => {
        entry.settled = true
        trimImagePreloadCache()
    })
    trimImagePreloadCache()
    return entry.promise
}

function disposeRetainedImage(url: string, entry: RetainedImagePreload) {
    retainedImagePreloads.delete(url)
    entry.cancelLoad()
    cancelQueuedImageDecode(entry.image)
    entry.image.removeAttribute('src')
}

function trimRetainedImagePreloads() {
    while (retainedImagePreloads.size > RETAINED_IMAGE_MAX) {
        const oldest = retainedImagePreloads.entries().next().value!
        disposeRetainedImage(oldest[0], oldest[1])
    }
}

export function clearRetainedImagePreloads() {
    for (const [url, entry] of retainedImagePreloads) disposeRetainedImage(url, entry)
}

export function retainImageUrl(url: string): Promise<boolean> {
    const normalizedUrl = url.trim()
    if (!normalizedUrl) return Promise.resolve(false)

    let entry = retainedImagePreloads.get(normalizedUrl)
    if (!entry) {
        const image = new Image()
        let cancelLoad = () => {}
        entry = {
            image,
            promise: loadImageElement(
                image,
                normalizedUrl,
                true,
                cancel => cancelLoad = cancel,
            ),
            cancelLoad: () => cancelLoad(),
        }
        retainedImagePreloads.set(normalizedUrl, entry)
    } else {
        retainedImagePreloads.delete(normalizedUrl)
        retainedImagePreloads.set(normalizedUrl, entry)
    }

    trimRetainedImagePreloads()
    return entry.promise
}

function getCssImageUrls(value: string): string[] {
    const urls: string[] = []
    for (const match of value.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/g)) {
        if (match[2]) urls.push(match[2])
    }
    return urls
}

function getRenderedImageUrls(root: DocumentFragment): string[] {
    const urls = new Set<string>()
    for (const image of root.querySelectorAll<HTMLImageElement>('img[src]')) {
        const url = image.getAttribute('src')
        if (url) urls.add(url)
    }
    for (const video of root.querySelectorAll<HTMLVideoElement>('video[poster]')) {
        const url = video.getAttribute('poster')
        if (url) urls.add(url)
    }
    for (const element of root.querySelectorAll<HTMLElement>('[style]')) {
        for (const url of getCssImageUrls(element.style.backgroundImage)) urls.add(url)
    }
    return [...urls]
}

// Swapping a broken image after mount would shift history the reader already scrolled past,
// so images that fail here become notices in the returned HTML instead.
export async function preloadRenderedChatImages(
    html: string,
    resolveBareImages?: (root: DocumentFragment) => Promise<boolean>,
): Promise<string> {
    if (!isChatImagePreloadingEnabled()) {
        clearRetainedImagePreloads()
        return html
    }
    const template = document.createElement('template')
    template.innerHTML = html
    let changed = await resolveBareImages?.(template.content) ?? false
    const failedUrls = new Set<string>()
    await Promise.all(getRenderedImageUrls(template.content).map(async (url) => {
        if (await retainImageUrl(url)) failedUrls.add(url)
    }))
    if (failedUrls.size > 0) {
        for (const image of template.content.querySelectorAll<HTMLImageElement>('img[src]')) {
            if (!failedUrls.has(image.getAttribute('src')!)) continue
            replaceBrokenChatImage(image)
            changed = true
        }
    }
    return changed ? template.innerHTML : html
}
