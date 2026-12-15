import { bytesToHex, bytesToUtf8, hexToBytes, utf8ToBytes } from '../util/bytes'
import DOMPurify from 'dompurify'
import css, { type CssAtRuleAST, type CssDeclarationAST } from '@adobe/css-tools'
import cssSelectorParser from 'postcss-selector-parser'
import { DBState } from '../stores.svelte'
import { INLAY_ID_ATTRIBUTE } from '../util/inlayTokens'
import { risuChatParser } from './cbsParser'
import {
    applyHiddenImageTheme,
    hiddenImageSrc,
    hideCssImageUrls,
    hideStyleRuleImages,
    hideStyleSheetImages,
    isSpacerImage,
} from './hideImages'
import { escapeHtml } from '../util/html'
import { renderChatMarkdown } from './markdownRender'

// Sanitizer hooks get no render context, so onboarding flips this while it sanitizes.
let showImagesForOnboarding = false

function shouldHideImages() {
    return !showImagesForOnboarding && !!DBState.db?.hideAllImages
}

DOMPurify.addHook('uponSanitizeElement', (node: HTMLElement, data) => {
    if (data.tagName === 'iframe') {
        const src = node.getAttribute('src') || ''
        if (!src.startsWith('https://www.youtube.com/embed/')) {
            return node.parentNode.removeChild(node)
        }
    }
    if (shouldHideImages()) {
        hideElementImages(node, data.tagName)
    }
    if (data.tagName === 'img') {
        const loading = node.getAttribute('loading')
        if (!loading) {
            node.setAttribute('loading', 'lazy')
        }
        const decoding = node.getAttribute('decoding')
        if (!decoding) {
            node.setAttribute('decoding', 'async')
        }
    }
})

// Attribute sources are left to hideAttributeImage, whose hook runs later.
function hideElementImages(node: Element, tagName: string) {
    const isImageInput = tagName === 'input' && node.getAttribute('type')?.toLowerCase() === 'image'
    if (tagName === 'img' || isImageInput) {
        if (!isSpacerImage(node.getAttribute('src') ?? '') || node.hasAttribute('srcset')) {
            node.setAttribute('src', hiddenImageSrc)
            node.setAttribute('alt', '')
            // picked up by styles.css for a default size
            node.setAttribute('data-risu-hidden-image', '')
        }
    } else if (tagName === 'style') {
        // Raw <style> blocks that skipped encodeStyle, e.g. <style type="text/css">
        node.textContent = hideStyleSheetImages(node.textContent ?? '')
    }
}

function hideAttributeImage(node: Element, data: { attrName: string; attrValue: string; keepAttr: boolean }) {
    const tagName = node.nodeName.toLowerCase()
    switch (data.attrName) {
        case 'style':
            data.attrValue = hideCssImageUrls(data.attrValue)
            return false
        case 'srcset':
        case 'imagesrcset':
            // a srcset candidate always wins over the placeholder in src
            data.keepAttr = false
            return true
        case 'poster':
        case 'background':
            data.attrValue = hiddenImageSrc
            return true
        case 'href':
        case 'xlink:href':
            if (tagName === 'image' || tagName === 'feimage') {
                data.attrValue = hiddenImageSrc
                return true
            }
            return false
    }
    return false
}

DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
    if (shouldHideImages() && hideAttributeImage(node, data)) {
        return
    }
    switch (data.attrName) {
        case 'class': {
            if (data.attrValue) {
                data.attrValue = data.attrValue
                    .split(' ')
                    .map(v => {
                        if (v.startsWith('hljs')) {
                            return v
                        }
                        if (v.startsWith('x-risu-')) {
                            return v
                        }
                        return 'x-risu-' + v
                    })
                    .join(' ')
            }
            break
        }
        case 'href': {
            if (data.attrValue.startsWith('http://') || data.attrValue.startsWith('https://')) {
                node.setAttribute('target', '_blank')
                break
            }
            data.attrValue = ''
            break
        }
    }
})

DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
    if (['IMG', 'SOURCE', 'VIDEO', 'AUDIO', 'STYLE'].includes(node.nodeName) && data.attrName === 'src') {
        if (data.attrValue.startsWith('blob:')) {
            data.forceKeepAttr = true
        }
    }
})

DOMPurify.addHook('afterSanitizeAttributes', node => {
    if (node.nodeName.toLowerCase() !== 'a' || node.getAttribute('target') !== '_blank') return

    const rel = node.getAttribute('rel')?.split(/\s+/).filter(Boolean) ?? []
    for (const required of ['noopener', 'noreferrer']) {
        if (!rel.some(value => value.toLowerCase() === required)) rel.push(required)
    }
    node.setAttribute('rel', rel.join(' '))
})

const trimPurifyConfig = {
    ADD_TAGS: [
        'iframe',
        'style',
        'risu-style',
        'x-em',
        'annotation',
        'semantics',
        'mrow',
        'mi',
        'mo',
        'mn',
        'msup',
        'msub',
        'mfrac',
        'msqrt',
    ],
    ADD_ATTR: [
        'allow',
        'allowfullscreen',
        'frameborder',
        'scrolling',
        'open',
        'risu-btn',
        'risu-form',
        'risu-trigger',
        'risu-mark',
        'risu-id',
        'x-hl-text',
        INLAY_ID_ATTRIBUTE,
    ],
}

const trimCache = new Map<string, string>()
const TRIM_CACHE_MAX = 200

export function trimMarkdown(data: string) {
    if (!data) return ''
    const cacheKey = `${DBState.db?.hideAllImages ? '1' : '0'}|${DBState.db?.returnCSSError ? '1' : '0'}|${data}`
    let cached = trimCache.get(cacheKey)
    if (cached === undefined) {
        cached = trimMarkdownUncached(data)
        if (trimCache.size >= TRIM_CACHE_MAX) {
            trimCache.delete(trimCache.keys().next().value!)
        }
        trimCache.set(cacheKey, cached)
    }
    // Theme after caching so color schemes stay out of the cache key.
    return applyHiddenImageTheme(cached, DBState.db?.colorScheme)
}

// Onboarding may bind clicks and inputs to chat variables; messages never may.
const onboardingPurifyConfig = {
    ...trimPurifyConfig,
    ADD_ATTR: [...trimPurifyConfig.ADD_ATTR, 'risu-change-var-name', 'risu-change-var-value'],
}

export function sanitizeOnboardingHtml(data: string) {
    showImagesForOnboarding = true
    try {
        return trimMarkdownUncached(encodeStyle(data), onboardingPurifyConfig)
    } finally {
        showImagesForOnboarding = false
    }
}

function trimMarkdownUncached(data: string, purifyConfig: typeof trimPurifyConfig = trimPurifyConfig) {
    // Most messages have no custom styles; skip building a DOM for them.
    if (!data.includes('<risu-style')) {
        return DOMPurify.sanitize(data, purifyConfig)
    }

    // Swap only real elements so attribute text stays inert and decoded CSS skips the HTML parser.
    const sourceRoot = new DOMParser().parseFromString(data, 'text/html').body
    const styleElements = Array.from(sourceRoot.querySelectorAll('risu-style'))
    const indexWidth = Math.max(1, `${styleElements.length - 1}`.length)
    // DOMPurify 3.4 drops XML-like text markers under SAFE_FOR_XML, so markers are numeric.
    let markerPrefix = '9'.repeat(32)
    while (data.includes(markerPrefix)) markerPrefix += '9'
    const markerSuffix = '8'.repeat(markerPrefix.length)
    const markerRegex = new RegExp(`(?:<span>)?${markerPrefix}(\\d{${indexWidth}})${markerSuffix}(?:</span>)?`, 'g')

    const replacements: ReturnType<typeof decodeStyleContent>[] = []
    for (const element of styleElements) {
        replacements.push(decodeStyleContent(element.textContent ?? ''))
        // An inline wrapper keeps DOMPurify from dropping a leading marker.
        const placeholder = sourceRoot.ownerDocument.createElement('span')
        placeholder.textContent = `${markerPrefix}${(replacements.length - 1).toString().padStart(indexWidth, '0')}${markerSuffix}`
        element.replaceWith(placeholder)
    }

    const sanitized = DOMPurify.sanitize(sourceRoot.innerHTML, purifyConfig)
    return sanitized.replace(markerRegex, (_marker, index: string) => {
        const decoded = replacements[Number(index)]
        if (decoded?.css === undefined) {
            return escapeHtml(decoded?.fallback ?? '')
        }
        // A literal </style is the only way out of the element once remounted.
        return `<style>${decoded.css.replaceAll(/<\/(?=style)/gi, '<\\/')}</style>`
    })
}

export function parseMarkdownSafe(
    data: string,
    arg: {
        forbidTags?: string[]
    } = {},
) {
    return DOMPurify.sanitize(renderChatMarkdown(data), {
        FORBID_TAGS: ['a', 'style', ...(arg.forbidTags || [])],
        FORBID_ATTR: ['style', 'href', 'class'],
    })
}

const styleRegex = /\<style\>(.+?)\<\/style\>/gms
export function encodeStyle(txt: string) {
    return txt.replaceAll(styleRegex, (f, c1) => {
        return '<risu-style>' + bytesToHex(utf8ToBytes(c1)) + '</risu-style>'
    })
}
function decodeStyleRule<T extends CssAtRuleAST | CssDeclarationAST>(rule: T): T {
    if (rule.type === 'rule') {
        for (let i = 0; i < rule.selectors.length; i++) {
            let slt: string = rule.selectors[i]
            if (slt) {
                const parser = cssSelectorParser(root => {
                    root.walkClasses(classes => {
                        if (!classes.value.startsWith('x-risu-')) {
                            classes.value = 'x-risu-' + classes.value
                        }
                    })
                })

                slt = parser.processSync(slt)

                rule.selectors[i] = '.chattext ' + slt
            }
        }
    }
    if (
        rule.type === 'media' ||
        rule.type === 'supports' ||
        rule.type === 'document' ||
        rule.type === 'host' ||
        rule.type === 'container'
    ) {
        for (let i = 0; i < rule.rules.length; i++) {
            rule.rules[i] = decodeStyleRule(rule.rules[i])
        }
    }
    if (rule.type === 'import') {
        if (rule.import.startsWith('data:')) {
            rule.import = 'data:,'
        }
    }
    return rule
}

function decodeStyleContent(hexText: string): { css?: string; fallback?: string } {
    try {
        let text = bytesToUtf8(hexToBytes(hexText))
        text = risuChatParser(text)
        const ast = css.parse(text)
        const rules = ast.stylesheet.rules
        for (let i = 0; i < rules.length; i++) {
            rules[i] = decodeStyleRule(rules[i])
            if (shouldHideImages()) {
                hideStyleRuleImages(rules[i])
            }
        }
        return {
            css: css.stringify(ast, {
                indent: '',
                compress: true,
            }),
        }
    } catch (error) {
        return {
            fallback: DBState.db.returnCSSError ? `CSS ERROR: ${error}` : '',
        }
    }
}
