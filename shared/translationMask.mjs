// Masking keeps per-generation IDs out of the cache key; scanning the string
// avoids a DOM round-trip that would rewrite raw message text.

import { htmlTagPattern, opensHtmlElement } from './html.mjs'

const notranslateHint = /\stranslate\s*=\s*["']?no\b/i
const notranslateAttribute = /(?:^|\s)translate\s*=\s*(["']?)no\1(?=[\s/]|$)/i

function findElementEnd(source, tagName, from) {
    const lowerName = tagName.toLowerCase()
    const tags = new RegExp(htmlTagPattern.source, 'g')
    tags.lastIndex = from
    let depth = 1
    for (let match = tags.exec(source); match; match = tags.exec(source)) {
        if (match[2].toLowerCase() !== lowerName) continue
        if (match[1]) {
            depth -= 1
            if (depth === 0) return tags.lastIndex
        } else if (opensHtmlElement(match[2], match[3])) {
            depth += 1
        }
    }
    return null
}

/** @returns {{ source: string, segments: string[] }} */
export function maskTranslationSource(source) {
    // Cheap probe: full-history reference scans call this for every message.
    if (!notranslateHint.test(source)) return { source, segments: [] }

    const segments = []
    let masked = ''
    let copiedUntil = 0
    const tags = new RegExp(htmlTagPattern.source, 'g')
    for (let match = tags.exec(source); match; match = tags.exec(source)) {
        const [openTag, closing, tagName, attributes] = match
        if (closing || !notranslateAttribute.test(attributes)) continue
        const end = opensHtmlElement(tagName, attributes)
            ? findElementEnd(source, tagName, tags.lastIndex)
            : tags.lastIndex
        // An unclosed element stays translatable rather than swallowing the rest.
        if (end === null) continue
        masked += source.slice(copiedUntil, match.index) + `<x-notrans n="${segments.length}"></x-notrans>`
        segments.push(source.slice(match.index, end))
        copiedUntil = end
        tags.lastIndex = Math.max(end, match.index + openTag.length)
    }
    masked += source.slice(copiedUntil)

    return { source: masked, segments }
}
