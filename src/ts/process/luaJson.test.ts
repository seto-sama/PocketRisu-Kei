import { readFile } from 'node:fs/promises'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { LuaFactory, type LuaEngine } from 'wasmoon'
import { mountLuaModule } from './luaBytecode'

let engine: LuaEngine

beforeAll(async () => {
    const factory = new LuaFactory()
    await mountLuaModule(factory, 'json.lua', await readFile('public/lua/json.lua', 'utf8'))
    engine = await factory.createEngine({ injectObjects: true, enableProxy: false })
    await engine.doString("json = require('json')")
})

afterAll(() => engine?.global.close())

function decode(input: string): unknown {
    engine.global.set('input', input)
    return engine.doStringSync('return json.decode(input)')
}

describe('Lua JSON decoding', () => {
    it.each([
        '',
        'Synthetic text 한글 日本語 😀'.repeat(10_000),
        'local text = "synthetic"\npath = "C:\\example"\n'.repeat(5_000),
    ])('preserves plain and escaped string contents (%#)', value => {
        expect(decode(JSON.stringify(value))).toBe(value)
    })

    it('decodes escaped Unicode and all JSON escape sequences', () => {
        expect(decode('"\\u0041\\ud55c\\uae00\\ud83d\\ude00\\/\\\\\\\"\\b\\f\\n\\r\\t"'))
            .toBe('A한글😀/\\"\b\f\n\r\t')
    })

    it('preserves escaped control bytes inside Lua strings', () => {
        const bytes = Array.from({ length: 32 }, (_, index) => index)
        engine.global.set('input', JSON.stringify(String.fromCharCode(...bytes)))
        expect(engine.doStringSync('local value = json.decode(input); return { value:byte(1, #value) }'))
            .toEqual(bytes)
        expect(() => engine.doStringSync('return json.decode(\'"text\' .. string.char(0) .. \'"\')'))
            .toThrow('control character in string')
    })

    it('keeps nested tables, numbers, booleans and null semantics', () => {
        expect(decode(' {"items":[{"text":"sample\\ntext","enabled":false,"missing":null}],"count":-1.25e2} \n'))
            .toEqual({ items: [{ text: 'sample\ntext', enabled: false }], count: -125 })
    })

    it('accepts JSON whitespace between tokens and rejects other leading control bytes', () => {
        expect(decode(' \t\r\n [ true, false, -1.5e2 ] \t\n')).toEqual([true, false, -150])
        for (const control of ['\v', '\f']) {
            expect(() => decode(`${control}[]`)).toThrow('unexpected character')
        }
    })

    it.each([
        ['"plain', 'expected closing quote'],
        ['"escaped\\', 'invalid escape char'],
        ['"text\\q"', 'invalid escape char'],
        ['"text\\u12x4"', 'invalid unicode escape'],
        ['"text\n"', 'control character in string'],
        ['"text" trailing', 'trailing garbage'],
    ])('rejects malformed strings (%#)', (input, error) => {
        expect(() => decode(input)).toThrow(error)
    })
})
