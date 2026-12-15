import { getCurrentCharacter, type character } from '../storage/database.svelte'
import { DBState, selIdState } from '../stores.svelte'
import { getFileSrc } from '../globalApi.svelte'
import { getUserIcon, pickHashRand, replaceAsync } from '../util'
import { getModuleAssets } from '../process/modules'
import { emotionImageToAsset, imageAssetExtensions } from '../characterAssets'
import { hiddenImageSrc } from './hideImages'
import { imageNoticeHtml, type ImageNoticeKind } from './imageNotice'
import { escapeHtml } from '../util/html'
import { editDistance } from '../util/editDistance'
import type { simpleCharacterArgument } from './types'

const assetRegex = /{{(raw|path|img|image|video|audio|bgm|bg|emotion|asset|video-img|source)::(.+?)}}/gms

function assetKind(ext: string | undefined) {
    const normalized = ext?.toLowerCase()
    return imageAssetExtensions.includes(normalized) ? 'image' : normalized
}

function getAssetSrc(assetArr: string[][], assetPaths: AssetPaths) {
    for (const asset of assetArr) {
        const key = asset[0].toLocaleLowerCase()
        assetPaths[key] ??= {
            srcPaths: [],
            ext: asset[2],
        }
        if (assetKind(assetPaths[key].ext) === assetKind(asset[2])) {
            assetPaths[key].srcPaths.push(asset[1])
        }
    }
}

const fileSrcCache = new Map<string, string>()

async function getFileSrcCached(path: string) {
    const cached = fileSrcCache.get(path)
    if (cached) {
        return cached
    }
    const src = await getFileSrc(path)
    fileSrcCache.set(path, src)
    return src
}

type AssetPaths = {
    [key: string]: {
        srcPaths: string[]
        ext?: string
    }
}

let assetsCache: AssetPaths | null = null
let assetsCacheCharacterId = ''

function resetCharacterAssetsCache(char: simpleCharacterArgument | character) {
    const assetPaths: AssetPaths = {}
    getAssetSrc(char.additionalAssets ?? [], assetPaths)
    // Characters not opened since the emotion-image removal still carry them until migration.
    getAssetSrc((char.emotionImages ?? []).map(emotionImageToAsset), assetPaths)
    getAssetSrc(getModuleAssets(), assetPaths)
    assetsCache = assetPaths
    assetsCacheCharacterId = char.chaId
}

$effect.root(() => {
    $effect(() => {
        const char = DBState.db.characters?.[selIdState.selId]
        if (char?.type === 'character') resetCharacterAssetsCache(char)
    })
})

function ensureAssetsCache(char: simpleCharacterArgument | character): AssetPaths {
    if (!assetsCache || assetsCacheCharacterId !== char.chaId) resetCharacterAssetsCache(char)
    return assetsCache!
}

const assetPromptTagRegex = /<assets\s+src\s*=\s*["']([^"']*)["'][^>]*>(?:\s*<\/assets>)?/gi
// Marks a resolved asset-prompt tag inside {{img::}} so it keeps the asset style.
const assetPromptMarker = '\uE9b5'
const assetPromptExtensionRegex = new RegExp(`\\.(?:${imageAssetExtensions.join('|')})$`, 'i')

// NFKC handles macOS NFD Hangul filenames and model-substituted full-width punctuation.
function normalizeAssetPromptName(name: string): string {
    return name
        .normalize('NFKC')
        .toLocaleLowerCase()
        .replace(/[\s_-]/g, '')
        .replace(assetPromptExtensionRegex, '')
}

function assetPromptKeys(char: simpleCharacterArgument | character) {
    const names = new Map<string, string>()
    for (const key of Object.keys(ensureAssetsCache(char))) {
        const normalized = normalizeAssetPromptName(key)
        if (!names.has(normalized)) names.set(normalized, key)
    }
    return names
}

export function resolveAssetPromptTags(data: string, char: simpleCharacterArgument | character) {
    if (!/<assets\s/i.test(data)) {
        return data
    }
    const names = assetPromptKeys(char)
    return data.replace(assetPromptTagRegex, (_full, name: string) => {
        const key = names.get(normalizeAssetPromptName(name))
        return key ? `{{img::${assetPromptMarker}${key}}}` : ''
    })
}

export async function resolveBareAssetSrc(
    name: string,
    char: simpleCharacterArgument | character,
): Promise<string | null> {
    const assetPaths = ensureAssetsCache(char)
    const key = assetPromptKeys(char).get(normalizeAssetPromptName(name))
    const match = key ? assetPaths[key] : getClosestMatch(char, name.toLocaleLowerCase(), assetPaths)
    return match ? getFileSrcCached(match.srcPaths[0]) : null
}

const bareAssetImageSelector =
    'img:not([src^="data:"]):not([src^="http:"]):not([src^="https:"]):not([src^="blob:"]):not([src^="file:"]):not([src^="/"]):not([noimage]):not([data-asset-lookup])'

// Bare asset names in <img src> come from older asset prompts and bot HTML.
export async function resolveBareAssetImages(
    root: ParentNode,
    onMissing?: (img: HTMLImageElement) => void,
): Promise<boolean> {
    const imgs = root.querySelectorAll<HTMLImageElement>(bareAssetImageSelector)
    if (imgs.length === 0) {
        return false
    }
    const currentCharacter = getCurrentCharacter()
    const dynamic = currentCharacter.prebuiltAssetStyle === 'dynamic'
    await Promise.all(
        Array.from(imgs, async img => {
            const name = img.getAttribute('src') ?? ''
            img.setAttribute('data-asset-lookup', '')
            const src =
                name.length <= 200 && !name.includes(':') ? await resolveBareAssetSrc(name, currentCharacter) : null
            img.removeAttribute('data-asset-lookup')
            if (img.getAttribute('src') !== name) {
                return
            }
            if (!src) {
                img.setAttribute('noimage', 'true')
                onMissing?.(img)
                return
            }
            // Sanitizer-stable classes, since pre-mount resolution runs before trimMarkdown.
            if (img.classList.length === 0) {
                img.classList.add('x-risu-asset-prompt-image')
                if (dynamic) img.classList.add('x-risu-asset-prompt-image-dynamic')
            }
            img.src = src
        }),
    )
    return true
}

const imageCBS = ['img', 'image', 'emotion', 'asset', 'bg', 'raw', 'path', 'source']
const videoExtensions = ['mp4', 'webm', 'avi', 'm4p', 'm4v']

export async function parseAdditionalAssets(
    data: string,
    char: simpleCharacterArgument | character,
    mode: 'normal' | 'back',
    arg: { ch: number; showImages?: boolean },
) {
    const hideImages = DBState.db.hideAllImages && !arg.showImages
    const assetWidthString =
        (DBState.db.assetWidth && DBState.db.assetWidth !== -1) || DBState.db.assetWidth === 0
            ? `max-width:${DBState.db.assetWidth}rem;`
            : ''

    const assetPaths = ensureAssetsCache(char)

    let needsSourceAccess = false
    let cx: number | null = null

    data = await replaceAsync(data, assetRegex, async (full: string, type: string, name: string) => {
        const fromAssetPrompt = name.startsWith(assetPromptMarker)
        if (fromAssetPrompt) name = name.slice(assetPromptMarker.length)
        const displayName = name.trim()
        name = name.toLocaleLowerCase()
        const assetNotice = (kind: ImageNoticeKind, detail = '') => {
            const html = imageNoticeHtml(kind, detail, assetWidthString)
            return type === 'image' ? `<div class="risu-inlay-image">${html}</div>\n` : html
        }

        if (hideImages && imageCBS.includes(type)) {
            // Backgrounds drop hidden assets instead of covering the screen with placeholders.
            if (mode === 'back') {
                return ''
            }
            switch (type) {
                case 'raw':
                case 'path':
                case 'source':
                    return hiddenImageSrc
                case 'bg':
                    return ''
                default:
                    return assetNotice('hidden')
            }
        }

        if (type === 'source') {
            needsSourceAccess = true
            switch (name) {
                case 'char': {
                    return '\uE9b4CHAR\uE9b4'
                }
                case 'user': {
                    return '\uE9b4USER\uE9b4'
                }
            }
        }

        let match = assetPaths[name]

        if (!match) {
            match = getClosestMatch(char, name, assetPaths)

            if (!match) {
                if (mode === 'normal' && (type === 'img' || type === 'image' || type === 'emotion')) {
                    return assetNotice('missingImage', displayName)
                }
                return ''
            }
        }

        let pSrc = match.srcPaths[0]

        if (match.srcPaths.length > 1) {
            if (cx === null) {
                const chatID = arg.ch
                cx = pickHashRand(chatID, (char.chaId || 'global') + chatID)
            }
            const selIndex = Math.floor(cx * match.srcPaths.length)
            pSrc = match.srcPaths[selIndex]
        }

        const p = await getFileSrcCached(pSrc)
        switch (type) {
            case 'raw':
            case 'path':
                return p
            case 'img':
            case 'emotion':
                if (fromAssetPrompt) {
                    const dynamic = char.prebuiltAssetStyle === 'dynamic' ? ' x-risu-asset-prompt-image-dynamic' : ''
                    return `<img class="x-risu-asset-prompt-image${dynamic}" src="${p}" alt="${p}" style="${assetWidthString} "/>`
                }
                return `<img src="${p}" alt="${p}" style="${assetWidthString} "/>`
            case 'image':
                return `<div class="risu-inlay-image"><img src="${p}" alt="${p}" style="${assetWidthString}"/></div>\n`
            case 'video':
                return `<video controls autoplay loop><source src="${p}" type="video/mp4"></video>\n`
            case 'video-img':
                return `<video autoplay muted loop><source src="${p}" type="video/mp4"></video>\n`
            case 'audio':
            case 'bgm': {
                const audioSrc = escapeHtml(p)
                const audioTitle = escapeHtml(displayName || 'Audio')
                const characterName = escapeHtml(char.name ?? '')
                return `<div class="risu-audio-player-slot" data-risu-audio-player="1" data-audio-src="${audioSrc}" data-audio-title="${audioTitle}" data-character-name="${characterName}"></div>\n`
            }
            case 'bg':
                if (mode === 'back') {
                    return `<div style="width:100%;height:100%;background: url(${p}); background-size: cover;"></div>`
                }
                break
            case 'asset': {
                if (match.ext && videoExtensions.includes(match.ext)) {
                    return `<video autoplay muted loop><source src="${p}" type="video/mp4"></video>\n`
                }
                return `<img src="${p}" alt="${p}" style="${assetWidthString} "/>\n`
            }
        }
        return ''
    })

    if (needsSourceAccess) {
        const chara = getCurrentCharacter()
        data = data.replace(/\uE9b4CHAR\uE9b4/g, chara.image ? await getFileSrc(chara.image) : '')

        data = data.replace(/\uE9b4USER\uE9b4/g, getUserIcon() ? await getFileSrc(getUserIcon()) : '')
    }

    return data
}

function getClosestMatch(char: simpleCharacterArgument | character, name: string, assetPaths: AssetPaths) {
    if (!char.additionalAssets) return null

    let closest = ''
    let closestDist = 999999
    let targetPath = ''
    let targetExt = ''

    const trimmedName = trimmer(name)
    for (const asset of char.additionalAssets) {
        const key = asset[0].toLocaleLowerCase()
        const dist = editDistance(trimmedName, trimmer(key))
        if (dist < closestDist) {
            closest = key
            closestDist = dist
            targetPath = asset[1]
            targetExt = asset[2]
        }
    }

    if (closestDist > DBState.db.assetMaxDifference) {
        return null
    }

    assetPaths[closest] = {
        srcPaths: [targetPath],
        ext: targetExt,
    }

    return assetPaths[closest]
}

const fuzzyMatchExtensions = [...imageAssetExtensions, ...videoExtensions, 'mp3', 'wav', 'ogg']

function trimmer(str: string) {
    for (const e of fuzzyMatchExtensions) {
        if (str.endsWith('.' + e)) {
            str = str.substring(0, str.length - e.length - 1)
        }
    }

    return str.trim().replace(/[_ -.]/g, '')
}
