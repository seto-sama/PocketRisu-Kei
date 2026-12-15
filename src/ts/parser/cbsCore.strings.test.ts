import fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import { risuChatParser } from './cbsParser'
import { cbs, trimVarPrefix, validCBSArgProp } from './__testCbsHelpers'

//#region module mocks

vi.mock(
    import('../storage/database.svelte'),
    () =>
        ({
            pocketKeiVer: '1234.5.67',
            getCurrentCharacter: () => ({}),
            getDatabase: () => ({}),
        }) as typeof import('../storage/database.svelte'),
)

vi.mock(import('../globalApi.svelte'), () => ({
    aiWatermarkingLawApplies: () => false,
    getFileSrc: () => Promise.resolve(''),
}))

const varStorage = vi.hoisted(
    () =>
        new Proxy(
            {},
            {
                get(_, prop) {
                    return trimVarPrefix(prop)
                },
            },
        ),
)

vi.mock(import('../stores.svelte'), () => {
    return {
        DBState: {
            db: {
                characters: [
                    {
                        chats: [
                            {
                                scriptstate: varStorage,
                            },
                        ],
                        defaultVariables: '',
                    },
                ],
                globalChatVariables: varStorage,
                templateDefaultVariables: '',
            },
        },
        selIdState: {
            selId: 0,
        },
    } as typeof import('../stores.svelte')
})

//#endregion

const validCBSArgPropLong = validCBSArgProp.filter(s => s.length > 1)

const quickParse = (op: string, ...args: (string | number)[]) => risuChatParser(cbs(op, ...args.map(String)))

test('startswith, endswith, contains', () => {
    fc.assert(
        fc.property(validCBSArgPropLong, validCBSArgPropLong, (a, b) => {
            fc.pre(!a.includes(b))

            expect(quickParse('startsWith', a, a.slice(0, -1))).toBe('1')
            expect(quickParse('startsWith', a, b)).toBe('0')

            expect(quickParse('endsWith', a, a.slice(-1))).toBe('1')
            expect(quickParse('endsWith', a, b)).toBe('0')

            expect(quickParse('contains', a, a.slice(0, -1))).toBe('1')
            expect(quickParse('contains', a, a.slice(-1))).toBe('1')
            expect(quickParse('contains', a, a)).toBe('1')
            expect(quickParse('contains', a, b)).toBe('0')
        }),
    )
})

test('replace', () => {
    fc.assert(
        fc.property(validCBSArgPropLong, validCBSArgPropLong, fc.nat(), (a, b, indexSeed) => {
            const index = indexSeed % a.length
            expect(quickParse('replace', a, a[index], b)).toBe(a.replaceAll(a[index], b))
        }),
    )
})

test('split', () => {
    fc.assert(
        fc.property(fc.array(validCBSArgPropLong), validCBSArgProp, (arr, b) => {
            const a = arr.join(b)

            expect(quickParse('split', a, b)).toBe(JSON.stringify(a.split(b)))
        }),
    )
})

test('trim', () => {
    expect(quickParse('trim', '  hello world  ')).toBe('hello world')
    expect(quickParse('trim', '  hello  \n  world  ')).toBe('hello  \n  world')
})

test('length', () => {
    expect(quickParse('length', 'Hello')).toBe('5')
})

test('capitalize, lower, upper', () => {
    expect(quickParse('capitalize', 'hello world')).toBe('Hello world')
    expect(quickParse('lower', 'Hello WORLD')).toBe('hello world')
    expect(quickParse('upper', 'Hello WORLD')).toBe('HELLO WORLD')
})

test('reverse', () => {
    const splitByPoints = (str: string) => [...str].reverse().join('')

    expect(quickParse('reverse', 'Hello World')).toBe('dlroW olleH')
    // Reverse code points, not grapheme clusters; see https://github.com/kwaroran/Risuai/pull/1151#issuecomment-3714792523.
    expect(quickParse('reverse', '👨‍👩‍👧‍👦')).toBe(splitByPoints('👨‍👩‍👧‍👦'))
})

test('unicodeencode', () => {
    fc.assert(
        fc.property(
            validCBSArgProp.filter(a => a.length > 0),
            fc.nat(),
            (a, indexSeed) => {
                const index = indexSeed % a.length
                expect(quickParse('unicodeencode', a, index)).toBe(String(a.charCodeAt(index)))
            },
        ),
    )
})

test('unicodedecode, u', () => {
    fc.assert(
        fc.property(fc.integer(), a => {
            expect(quickParse('unicodedecode', a)).toBe(String.fromCharCode(a))
            expect(quickParse('u', a.toString(16))).toBe(String.fromCharCode(a))
        }),
    )
})
