import { describe, expect, it } from 'vitest'
import { defaultColorScheme, withExportColorSchemes } from './colorScheme.js'

const pairs = { bgcolor: 'lightbg', borderc: 'lightborderc', darkBorderc: 'darkborderc', darkbutton: 'button', textcolor: 'maintext', textcolor2: 'subtext', draculared: 'danger' }
const scheme = { ...defaultColorScheme, lightbg: '#123456', accent: '#abcdef', scoped: '#654321', futureToken: '#112233' }

function assertScheme(value) {
    for (const [alias, key] of Object.entries(pairs)) expect(value[alias]).toBe(scheme[key])
    for (const key of Object.keys(scheme)) expect(value[key]).toEqual(scheme[key])
}

describe('withExportColorSchemes', () => {
    it('copies active and saved colors, retaining extensions and preferring canonical values', () => {
        const source = { colorScheme: { ...scheme, bgcolor: '#000000' }, themePresets: [{ colorScheme: scheme }] }
        const before = structuredClone(source)
        const result = withExportColorSchemes(source)
        assertScheme(result.colorScheme)
        assertScheme(result.themePresets[0].colorScheme)
        result.colorScheme.lightbg = '#000000'
        result.themePresets[0].colorScheme.accent = '#000000'
        expect(source).toEqual(before)
    })

    it.each([
        { input: undefined, expected: defaultColorScheme },
        { input: { bgcolor: '#123456', accent: '#abcdef' }, expected: { ...defaultColorScheme, lightbg: '#123456', accent: '#abcdef' } },
        { input: { lightbg: undefined, textcolor: '#123123', type: 'invalid' }, expected: { ...defaultColorScheme, maintext: '#123123' } },
    ])('repairs missing/old colors: $input', ({ input, expected }) => {
        const result = withExportColorSchemes({ colorScheme: input }).colorScheme
        expect(result).toMatchObject(expected)
        for (const [alias, key] of Object.entries(pairs)) expect(result[alias]).toBe(expected[key])
    })
})
