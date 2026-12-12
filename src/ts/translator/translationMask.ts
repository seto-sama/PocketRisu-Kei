import { maskTranslationSource } from '../../../shared/translationMask.mjs'

const placeholderSource = String.raw`<x-notrans\s+n\s*=\s*["']?(\d+)["']?\s*(?:\/>|>\s*<\/x-notrans\s*>)`
const placeholderPattern = new RegExp(placeholderSource, 'gi')
const placeholderProbe = new RegExp(placeholderSource, 'i')

export interface MaskedTranslationSource {
    source: string
    restore: (translated: string, mode?: 'preview' | 'final') => string
}

// A translation carried over from a masked source may still hold placeholders.
const unmasked = (source: string): MaskedTranslationSource => ({
    source,
    restore: stripTranslationPlaceholders,
})

export function maskUntranslatable(source: string): MaskedTranslationSource {
    const { source: masked, segments } = maskTranslationSource(source)
    if (segments.length === 0) return unmasked(source)
    const layout = placeholderLayout(masked, segments.length)

    return {
        source: masked,
        restore(translated, mode) {
            const used = new Set<number>()
            const restored = translated.replace(placeholderPattern, (_match, index: string) => {
                const segmentIndex = Number(index)
                if (segmentIndex >= segments.length || used.has(segmentIndex)) return ''
                used.add(segmentIndex)
                return segments[segmentIndex]
            })
            if (mode === 'preview') return restored
            // A placeholder the translator dropped must not lose its element.
            const missing = segments.flatMap((segment, index) => used.has(index) ? [] : [{ segment, ...layout.anchors[index] }])
            return missing.length ? reinsert(restored, missing, layout.bodyParagraphs) : restored
        },
    }
}

const PARAGRAPH_BREAK = /\n[ \t]*\n/
const placeholderOf = (index: number) => `<x-notrans n="${index}"></x-notrans>`

interface Anchor {
    // Body paragraphs are counted without the ones that hold nothing but placeholders.
    paragraph: number
    placement: 'own' | 'start' | 'line' | 'inline'
}

// Where each placeholder sat in the masked source: alone in a paragraph (before body paragraph `paragraph`),
// or opening, starting a line in, or inside body paragraph `paragraph`.
function placeholderLayout(masked: string, count: number) {
    const paragraphs = masked.split(PARAGRAPH_BREAK)
    const isBody = paragraphs.map(text => text.replace(placeholderPattern, '').trim() !== '')
    const anchors: Anchor[] = []
    for (let index = 0; index < count; index++) {
        const placeholder = placeholderOf(index)
        const at = paragraphs.findIndex(text => text.includes(placeholder))
        const text = paragraphs[Math.max(0, at)]
        const before = text.slice(0, text.indexOf(placeholder))
        const paragraph = isBody.slice(0, Math.max(0, at)).filter(Boolean).length
        anchors.push({
            paragraph,
            placement: !isBody[at] ? 'own'
                : !before.trim() ? 'start'
                : /\n[ \t]*$/.test(before) ? 'line'
                : 'inline',
        })
    }
    return { anchors, bodyParagraphs: Math.max(1, isBody.filter(Boolean).length) }
}

// Puts dropped elements back in the matching paragraph of the translation, scaled when it has a different count.
function reinsert(translated: string, missing: (Anchor & { segment: string })[], bodyParagraphs: number): string {
    const parts = translated.split(new RegExp(`(${PARAGRAPH_BREAK.source})`))
    const paragraphs = (parts.length + 1) / 2
    // Maps a position in 0..from onto 0..to.
    const scale = (position: number, from: number, to: number) =>
        from === to ? position : Math.round(position * to / Math.max(1, from))
    const within = (anchor: Anchor) => 2 * Math.min(paragraphs - 1, scale(anchor.paragraph, bodyParagraphs - 1, paragraphs - 1))

    for (const anchor of missing) {
        if (anchor.placement === 'line') parts[within(anchor)] += '\n' + anchor.segment
        if (anchor.placement === 'inline') parts[within(anchor)] += ' ' + anchor.segment
    }
    for (const anchor of missing.filter(item => item.placement === 'start').reverse()) {
        parts[within(anchor)] = anchor.segment + ' ' + parts[within(anchor)]
    }
    // Own paragraphs go between paragraphs, back to front so earlier splices keep their indexes.
    for (const anchor of missing.filter(item => item.placement === 'own').reverse()) {
        const boundary = Math.min(paragraphs, scale(anchor.paragraph, bodyParagraphs, paragraphs))
        if (boundary === paragraphs) parts.push('\n\n', anchor.segment)
        else parts.splice(2 * boundary, 0, anchor.segment, '\n\n')
    }
    return parts.join('')
}

export function stripTranslationPlaceholders(source: string) {
    return source.replace(placeholderPattern, '')
}

export function stripIncompleteTranslationPlaceholder(source: string) {
    // A snapshot may end anywhere inside the opening or closing tag.
    const text = source.replace(/<x-notrans\b[^>]*[^\/>]>\s*(?:<[^>]*)?$/i, '')
    const start = text.lastIndexOf('<')
    if (start < 0) return text
    const tail = text.slice(start).toLowerCase()
    return '<x-notrans'.startsWith(tail) || /^<x-notrans\b[^>]*$/.test(tail)
        ? text.slice(0, start)
        : text
}

export function hasTranslationPlaceholders(source: string) {
    return placeholderProbe.test(source)
}

export function getTranslationSourceKey(source: string) {
    return maskTranslationSource(source).source
}
