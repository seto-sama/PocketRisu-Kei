import fc from 'fast-check'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { risuChatParser } from './cbsParser'
import { trimVarPrefix, validCBSArgProp } from './__testCbsHelpers'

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

const template = (op: string, body: string) => `0 {{${op}}}${body}{{/}} 9`
const quickParse = (...args: Parameters<typeof template>) => risuChatParser(template(...args))

const indentedBody = `

  C  
  B  
  S  

`

test.each([
    {
        source: 'direct CBS reads',
        text: '{{getvar::mood}}/{{getglobalvar::tone}}',
        expected: 'happy/warm',
    },
    {
        source: '#when chat-variable conditions',
        text: template('#when::mood::vis::happy', 'CBS'),
        expected: '0 CBS 9',
    },
    {
        source: '#when toggle conditions',
        text: template('#when::keep::feature_enabled::tis::0', 'CBS'),
        expected: '0 CBS 9',
    },
])('applies temporary overrides to $source for a single parse', ({ text, expected }) => {
    const storedResult = risuChatParser(text)

    expect(
        risuChatParser(text, {
            variableOverrides: {
                chat: { mood: 'happy' },
                global: { tone: 'warm', toggle_feature_enabled: '0' },
            },
        }),
    ).toBe(expected)
    expect(risuChatParser(text)).toBe(storedResult)
})

afterEach(() => {
    vi.resetAllMocks()
})

describe.each([
    { op: '#if', whitespace: 'trims line starts and block edges', renderedBody: 'C  \nB  \nS' },
    { op: '#if_pure', whitespace: 'preserves all whitespace', renderedBody: indentedBody },
])('$op', ({ op, whitespace, renderedBody }) => {
    test.each(['1', 'true', '1 trailing input', 'true trailing input'])('renders for "%s"', condition => {
        expect(quickParse(`${op} ${condition}`, 'CBS')).toBe('0 CBS 9')
    })

    test.each(['0', 'false', ' 1', '  true', 'TRUE'])('does not render for "%s"', condition => {
        expect(quickParse(`${op} ${condition}`, 'CBS')).toBe('0  9')
    })

    test(whitespace, () => {
        expect(quickParse(`${op} 1`, indentedBody)).toBe(`0 ${renderedBody} 9`)
    })

    test('evaluates nested conditions and preserves the whitespace mode', () => {
        expect(quickParse(`${op} 1`, template(`${op} 1`, indentedBody))).toBe(`0 0 ${renderedBody} 9 9`)
        expect(quickParse(`${op} 1`, template(`${op} 0`, indentedBody))).toBe('0 0  9 9')
        expect(quickParse(`${op} 0`, template(`${op} 1`, indentedBody))).toBe('0  9')
        expect(quickParse(`${op} 0`, template(`${op} 0`, indentedBody))).toBe('0  9')
    })
})

describe('#when', () => {
    test('renders when "1" or "true"', () => {
        expect(quickParse('#when::1', 'CBS')).toBe(`0 CBS 9`)
        expect(quickParse('#when::true', 'CBS')).toBe(`0 CBS 9`)
    })

    test('does not render when anything else', () => {
        expect(quickParse('#when::0', 'CBS')).toBe('0  9')
        expect(quickParse('#when::false', 'CBS')).toBe('0  9')

        expect(quickParse('#when::TRUE', 'CBS')).toBe(`0  9`)
    })

    test('removes line breaks at block start/end, preserves all other whitespaces', () => {
        expect(quickParse('#when::1', indentedBody)).toBe(`0 ${indentedBody.replaceAll(/(^\n+|\n+$)/g, '')} 9`)
    })

    test('can be nested', () => {
        expect(quickParse('#when 1', template('#when 1', 'CBS'))).toBe(`0 0 CBS 9 9`)
        expect(quickParse('#when 1', template('#when 0', 'CBS'))).toBe(`0 0  9 9`)
        expect(quickParse('#when 0', template('#when 1', 'CBS'))).toBe(`0  9`)
        expect(quickParse('#when 0', template('#when 0', 'CBS'))).toBe(`0  9`)
    })

    test('can omit :: without operators', () => {
        expect(quickParse('#when 1', 'CBS')).toBe(`0 CBS 9`)
        expect(quickParse('#when 0', 'CBS')).toBe('0  9')
    })

    describe('Operators: equality/inequality', () => {
        test('::is, isnot', () => {
            fc.assert(
                fc.property(validCBSArgProp, validCBSArgProp, (a, b) => {
                    fc.pre(a !== b)

                    expect(quickParse(`#when::${a}::is::${a}`, 'CBS')).toBe('0 CBS 9')
                    expect(quickParse(`#when::${a}::is::${b}`, 'CBS')).toBe('0  9')

                    expect(quickParse(`#when::${a}::isnot::${a}`, 'CBS')).toBe('0  9')
                    expect(quickParse(`#when::${a}::isnot::${b}`, 'CBS')).toBe('0 CBS 9')
                }),
            )
        })

        test('::>, >=, <=, <', () => {
            fc.assert(
                fc.property(fc.integer(), fc.integer(), (a, b) => {
                    fc.pre(a > b)

                    expect(quickParse(`#when::${a}::>::${a}`, 'CBS')).toBe('0  9')
                    expect(quickParse(`#when::${a}::>::${b}`, 'CBS')).toBe('0 CBS 9')
                    expect(quickParse(`#when::${b}::>::${a}`, 'CBS')).toBe('0  9')

                    expect(quickParse(`#when::${a}::>=::${a}`, 'CBS')).toBe('0 CBS 9')
                    expect(quickParse(`#when::${a}::>=::${b}`, 'CBS')).toBe('0 CBS 9')
                    expect(quickParse(`#when::${b}::>=::${a}`, 'CBS')).toBe('0  9')

                    expect(quickParse(`#when::${a}::<=::${a}`, 'CBS')).toBe('0 CBS 9')
                    expect(quickParse(`#when::${a}::<=::${b}`, 'CBS')).toBe('0  9')
                    expect(quickParse(`#when::${b}::<=::${a}`, 'CBS')).toBe('0 CBS 9')

                    expect(quickParse(`#when::${a}::<::${a}`, 'CBS')).toBe('0  9')
                    expect(quickParse(`#when::${a}::<::${b}`, 'CBS')).toBe('0  9')
                    expect(quickParse(`#when::${b}::<::${a}`, 'CBS')).toBe('0 CBS 9')
                }),
            )
        })
    })

    describe('Operators: logical', () => {
        test('::and', () => {
            expect(quickParse('#when::1::and::1', 'CBS')).toBe(`0 CBS 9`)
            expect(quickParse('#when::1::and::not::true', 'CBS')).toBe(`0  9`)

            expect(quickParse('#when::1::and::0', 'CBS')).toBe(`0  9`)
            expect(quickParse('#when::1::and::not::false', 'CBS')).toBe(`0 CBS 9`)
        })

        test('::or', () => {
            expect(quickParse('#when::0::or::1', 'CBS')).toBe(`0 CBS 9`)
            expect(quickParse('#when::0::or::not::true', 'CBS')).toBe(`0  9`)

            expect(quickParse('#when::0::or::0', 'CBS')).toBe(`0  9`)
            expect(quickParse('#when::0::or::not::false', 'CBS')).toBe(`0 CBS 9`)
        })

        test('right-to-left evaluation', () => {
            expect(quickParse('#when::1::or::0::and::0', 'CBS')).toBe(`0 CBS 9`)
            expect(quickParse('#when::0::or::1::and::0', 'CBS')).toBe(`0  9`)
            expect(quickParse('#when::0::or::0::and::1', 'CBS')).toBe(`0  9`)

            expect(quickParse('#when::1::and::1::or::0', 'CBS')).toBe(`0 CBS 9`)
            expect(quickParse('#when::1::and::0::or::1', 'CBS')).toBe(`0 CBS 9`)
            expect(quickParse('#when::0::and::1::or::1', 'CBS')).toBe(`0  9`)
        })
    })

    describe('Operators: whitespaces', () => {
        test('::keep preserves all whitespaces', () => {
            expect(quickParse('#when::keep::1', indentedBody)).toBe(`0 ${indentedBody} 9`)
        })

        test('::legacy trims start of the block, end of the block, and start of each line', () => {
            expect(quickParse('#when::legacy::1', indentedBody)).toBe(`0 C  \nB  \nS 9`)
        })
    })

    describe('Operators: variables', () => {
        test('::var, toggle', () => {
            expect(quickParse('#when::var::true', 'CBS')).toBe(`0 CBS 9`)
            expect(quickParse('#when::toggle::true', 'CBS')).toBe(`0 CBS 9`)

            fc.assert(
                fc.property(
                    validCBSArgProp.filter(s => s !== '1' && s !== 'true'),
                    anythingElse => {
                        expect(quickParse(`#when::var::${anythingElse}`, 'CBS')).toBe(`0  9`)
                        expect(quickParse(`#when::toggle::${anythingElse}`, 'CBS')).toBe(`0  9`)
                    },
                ),
            )
        })

        test('::vis, visnot, tis, tisnot', () => {
            fc.assert(
                fc.property(validCBSArgProp, validCBSArgProp, (a, b) => {
                    fc.pre(a !== b)

                    expect(quickParse(`#when::${a}::vis::${a}`, 'CBS')).toBe(`0 CBS 9`)
                    expect(quickParse(`#when::${a}::vis::${b}`, 'CBS')).toBe(`0  9`)
                    expect(quickParse(`#when::${a}::tis::${a}`, 'CBS')).toBe(`0 CBS 9`)
                    expect(quickParse(`#when::${a}::tis::${b}`, 'CBS')).toBe(`0  9`)

                    expect(quickParse(`#when::${a}::visnot::${a}`, 'CBS')).toBe(`0  9`)
                    expect(quickParse(`#when::${a}::visnot::${b}`, 'CBS')).toBe(`0 CBS 9`)
                    expect(quickParse(`#when::${a}::tisnot::${a}`, 'CBS')).toBe(`0  9`)
                    expect(quickParse(`#when::${a}::tisnot::${b}`, 'CBS')).toBe(`0 CBS 9`)
                }),
            )
        })
    })

    describe('else', () => {
        test.each([
            { layout: 'single line', body: 'CBS{{:else}}SBC' },
            { layout: 'multiple lines', body: 'CBS\n{{:else}}\nSBC' },
        ])('selects the matching branch across $layout', ({ body }) => {
            expect(quickParse('#when::1', body)).toBe('0 CBS 9')
            expect(quickParse('#when::0', body)).toBe('0 SBC 9')
        })

        test('::keep preserves branch whitespace except for the standalone :else delimiter line', () => {
            const revBody = [...indentedBody].reverse().join('')

            // The delimiter line and its separating newline are syntax, not part of either branch.
            expect(quickParse('#when::keep::1', `${indentedBody}{{:else}}${revBody}`)).toBe(
                `0 ${indentedBody.replace(/\n$/, '')} 9`,
            )
            expect(quickParse('#when::keep::0', `${indentedBody}{{:else}}${revBody}`)).toBe(
                `0 ${revBody.replace(/^\n/, '')} 9`,
            )
        })

        test('works in and out of a nested #when', () => {
            const nestedTemplate = (a: string, b: string) => `{{#when ${a}}}
{{#when ${b}}}CBS{{:else}}SBC{{/}}
{{:else}}
ABC
{{/}}`

            expect(risuChatParser(nestedTemplate('1', '1'))).toBe(`CBS`)
            expect(risuChatParser(nestedTemplate('1', '0'))).toBe(`SBC`)
            expect(risuChatParser(nestedTemplate('0', '1'))).toBe(`ABC`)
            expect(risuChatParser(nestedTemplate('0', '0'))).toBe(`ABC`)
        })

        test('evaluates the current #each slot value', () => {
            const template = `{{#each [1, 2, 3] as n}}
{{#when::{{slot::n}}::is::2}}
CBS{{slot::n}}
{{:else}}
SBC{{slot::n}}
{{/}}
{{/}}`
            expect(risuChatParser(template)).toBe(`SBC1CBS2SBC3`)
        })
    })
})
