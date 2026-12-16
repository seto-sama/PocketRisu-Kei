import { describe, expect, it } from 'vitest'
import { createContentReferenceCollector, matchContentReferences } from '../../../shared/contentReferences.mjs'
import { getTranslationSourceKey, maskUntranslatable, stripIncompleteTranslationPlaceholder } from './translationMask'

const widget = (id: string) => `<x-widget translate="no">{{inlay::${id}}}</x-widget>`
const placeholder = '<x-notrans n="0"></x-notrans>'

describe('translation masking', () => {
    it.each([placeholder, '<x-notrans n="0" />'])('waits for the complete marker %s', marker => {
        for (let end = 0; end < marker.length; end++) {
            expect(stripIncompleteTranslationPlaceholder('Text' + marker.slice(0, end))).toBe('Text')
        }
        expect(stripIncompleteTranslationPlaceholder('Text' + marker)).toBe('Text' + marker)
    })

    it.each([
        [
            'nothing without a translate="no" marker',
            '"Hi," she said. <x-widget>{{inlay::a}}</x-widget> & <b>more</b>',
            null,
        ],
        ['self-closing tags', '<x-widget translate="no" />\nText', `${placeholder}\nText`],
        [
            'only the outermost nested element',
            '<p>A</p><div translate="no"><div translate="no">x</div></div><p>B</p>',
            `<p>A</p>${placeholder}<p>B</p>`,
        ],
    ])('masks %s', (_case, source, expected) => {
        expect(getTranslationSourceKey(source)).toBe(expected ?? source)
    })

    it('keys raw text by its masked source so live references survive widget changes', () => {
        const key = getTranslationSourceKey(`Hello.\n\n${widget('a')}\n\nBye & <3`)
        const collector = createContentReferenceCollector('translation')
        collector.addChat({ message: [{ data: `Hello.\n\n${widget('b')}\n\nBye & <3` }] })

        expect(key).toBe(`Hello.\n\n${placeholder}\n\nBye & <3`)
        expect(matchContentReferences(collector.result(), [key, 'unused']).used).toEqual([true, false])
    })

    it('restores tags in place and ignores stray placeholders', () => {
        const { restore } = maskUntranslatable(`One\n${widget('a')}\nTwo`)

        expect(restore('Uno\n<x-notrans n="0" />\nDos')).toBe(`Uno\n${widget('a')}\nDos`)
        expect(maskUntranslatable('Hello').restore(`Hallo${placeholder}`)).toBe('Hallo')
    })

    it('puts a dropped tag back where it sat in the source', () => {
        const { restore } = maskUntranslatable(
            `First.\n\n${widget('a')}\n\nSecond.\n\nThird with ${widget('b')} inline.\nLast line.\n${widget('c')}`,
        )

        expect(restore('Erst.\n\nZweit.\n\nDritt inline.\nLetzte Zeile.')).toBe(
            `Erst.\n\n${widget('a')}\n\nZweit.\n\nDritt inline.\nLetzte Zeile. ${widget('b')}\n${widget('c')}`,
        )
        expect(maskUntranslatable(`Hello.\n\n${widget('d')}`).restore('Hallo.')).toBe(`Hallo.\n\n${widget('d')}`)
        expect(maskUntranslatable(`${widget('e')} opened the door.`).restore('öffnete die Tür.')).toBe(
            `${widget('e')} öffnete die Tür.`,
        )
    })
})
