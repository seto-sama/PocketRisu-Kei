import { describe, expect, test } from 'vitest'
import './__testCbsHelpers'
import { risuChatParser } from './cbsParser'
import { risuUnescape } from './cbsCore'

const parse = (s: string): string => risuUnescape(risuChatParser(s))

test('bo, bc', () => {
    expect(parse('{{bo}}')).toBe('{{')
    expect(parse('{{bc}}')).toBe('}}')
})

test('br', () => {
    expect(parse('{{br}}')).toBe('\n')
})

test('cbr', () => {
    expect(parse('{{cbr}}')).toBe('\\n')
})

test('decbo, decbc', () => {
    expect(parse('{{decbo}}')).toBe('{')
    expect(parse('{{decbc}}')).toBe('}')
})

test(';', () => {
    expect(parse('{{;}}')).toBe(';')
})

test('()', () => {
    expect(parse('{{(}}')).toBe('(')
    expect(parse('{{)}}')).toBe(')')
})

test('<>', () => {
    expect(parse('{{<}}')).toBe('&lt;')
    expect(parse('{{>}}')).toBe('&gt;')
})

test('#pure', () => {
    expect(risuChatParser('{{#pure}} {{br}} {{/}}')).toBe('{{br}}')
})

test('#puredisplay', () => {
    expect(risuChatParser('{{#puredisplay}}{{br}}{{/}}')).toBe('\\{\\{br\\}\\}')
})

describe('#escape', () => {
    test('preserves nested CBS without evaluating it and trims whitespace', () => {
        expect(parse('{{#escape}}\n{{br}}\n{{/}}')).toBe('{{br}}')
    })

    test('::keep preserves all whitespaces', () => {
        expect(parse('{{#escape::keep}}\n{{br}}\n{{/}}')).toBe('\n{{br}}\n')
    })
})

test('angle-bracket name tags are parsed even without other CBS', () => {
    expect(risuChatParser('hi <char>, a{b}#}', { consistantChar: true })).toBe('hi botname, a{b}#}')
})

test('preserves literal delimiters and unfinished tags around name substitutions', () => {
    expect(risuChatParser('}} #} {{char}} {text} {{unfinished', { consistantChar: true })).toBe(
        '}} #} botname {text} {{unfinished',
    )
})

test('resumes evaluation after a pure block with nested literal blocks', () => {
    expect(risuChatParser('{{#pure}}{{#if 1}}{{char}}{{/}}{{/}} {{char}}', { consistantChar: true })).toBe(
        '{{#if 1}}{{char}}{{/}} botname',
    )
})
