import { maskTranslationSource } from '../../../shared/translationMask.mjs'

const placeholderSource = String.raw`<x-notrans\s+n\s*=\s*["']?(\d+)["']?\s*(?:\/>|>\s*<\/x-notrans\s*>)`
const placeholderPattern = new RegExp(placeholderSource, 'gi')
const placeholderProbe = new RegExp(placeholderSource, 'i')

export interface MaskedTranslationSource {
    source: string
    restore: (translated: string) => string
}

// A translation carried over from a masked source may still hold placeholders.
const unmasked = (source: string): MaskedTranslationSource => ({
    source,
    restore: stripTranslationPlaceholders,
})

export function maskUntranslatable(source: string): MaskedTranslationSource {
    const { source: masked, segments } = maskTranslationSource(source)
    if (segments.length === 0) return unmasked(source)

    return {
        source: masked,
        restore(translated) {
            const used = new Set<number>()
            let restored = translated.replace(placeholderPattern, (_match, index: string) => {
                const segmentIndex = Number(index)
                if (segmentIndex >= segments.length || used.has(segmentIndex)) return ''
                used.add(segmentIndex)
                return segments[segmentIndex]
            })
            // A placeholder the translator dropped must not lose its element.
            const missing = segments.filter((_segment, segmentIndex) => !used.has(segmentIndex))
            if (missing.length > 0) {
                restored += '\n\n' + missing.join('\n\n')
            }
            return restored
        },
    }
}

export function stripTranslationPlaceholders(source: string) {
    return source.replace(placeholderPattern, '')
}

export function hasTranslationPlaceholders(source: string) {
    return placeholderProbe.test(source)
}

export function getTranslationSourceKey(source: string) {
    return maskTranslationSource(source).source
}
