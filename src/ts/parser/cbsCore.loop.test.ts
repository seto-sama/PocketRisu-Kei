import { beforeEach, describe, expect, test } from 'vitest'
import { resetChatVariables } from './__testCbsHelpers'
import { risuChatParser } from './cbsParser'

import { setChatVar } from './chatVar.svelte'

const template = (op: string, body: string) => `{{${op}}}${body}{{/}}`
const quickParse = (...args: Parameters<typeof template>) => risuChatParser(template(...args))

beforeEach(resetChatVariables)

describe('#each', () => {
    test('can loop over a simple array literal', () => {
        expect(quickParse('#each [1, 2, 3] as n', '{{slot::n}} ')).toBe('123')
    })

    test('can loop over a simple array in a variable', () => {
        setChatVar('arr', JSON.stringify([1, 2, 3]))
        expect(quickParse('#each {{getvar::arr}} as n', '{{slot::n}} ')).toBe('123')
    })

    test('can loop over a 2D array literal', () => {
        expect(
            quickParse('#each::keep [[1, 2], [3, 4]] as x', template('#each::keep {{slot::x}} as y', '{{slot::y}}\n')),
        ).toBe('1\n2\n3\n4\n')
    })

    test('empty array produces no output', () => {
        expect(quickParse('#each [] as n', '{{slot::n}} ')).toBe('')
    })

    test('does nothing when not a JSON array, pass the input as is', () => {
        expect(quickParse('#each a,b,c as n', '{{slot::n}} ')).toBe('a,b,c')
        expect(quickParse('#each {{getvar::aa}} as n', '{{slot::n}} ')).toBe('')
        expect(quickParse('#each [1][2] as n', '{{slot::n}} ')).toBe('[1][2]')
    })

    test('trims whitespace from its body', () => {
        expect(quickParse('#each [1, 2, 3] as n', ' \n - {{slot::n}}\n  ')).toBe(`- 1- 2- 3`)
    })

    test('can be nested', () => {
        expect(
            quickParse('#each::keep [1, 2] as x', template('#each::keep [3, 4] as y', '{{slot::x}}{{slot::y}}\n')),
        ).toBe('13\n14\n23\n24\n')
    })

    test('works in #when ... :else', () => {
        const nestedTemplate = (a: string) =>
            `{{#when ${a}}}\n{{#each [1, 2, 3] as n}}{{slot::n}}{{/}}\n{{:else}}\n{{#each [3, 2, 1] as n}}{{slot::n}}{{/}}\n{{/}}`

        expect(risuChatParser(nestedTemplate('1'))).toBe('123')
        expect(risuChatParser(nestedTemplate('0'))).toBe('321')
    })

    test('can omit "as"', () => {
        expect(quickParse('#each [1, 2, 3] n', '{{slot::n}} ')).toBe('123')
    })

    describe('Operators: whitespaces', () => {
        test('::keep preserves all whitespaces', () => {
            expect(quickParse('#each::keep [1, 2, 3] as n', '  - {{slot::n}}\n')).toBe(`  - 1\n  - 2\n  - 3\n`)
        })
    })
})
