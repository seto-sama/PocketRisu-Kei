import { expect, test } from 'vitest'
import './__testCbsHelpers'
import { risuChatParser } from './cbsParser'
import { risuUnescape } from './cbsCore'

const parse = (s: string): string => risuUnescape(risuChatParser(s))

test('literal delimiters, newlines and HTML escapes', () => {
  expect(parse('{{bo}}{{bc}}{{decbo}}{{decbc}}')).toBe('{{}}{}')
  expect(parse('{{br}}{{cbr}}')).toBe('\n\\n')
  expect(parse('{{;}}{{(}}{{)}}{{<}}{{>}}')).toBe(';()&lt;&gt;')
})

test.each([
  ['#pure', '{{br}}'],
  ['#puredisplay', '\\{\\{br\\}\\}'],
  ['#escape', '{{br}}'],
  ['#escape::keep', '\n{{br}}\n'],
])('%s preserves literal tags', (op, expected) => {
  expect(parse(`{{${op}}}\n{{br}}\n{{/}}`)).toBe(expected)
})

test('#code decodes escapes after removing literal line breaks', () => {
  expect(parse('{{#code}}\n\\u0041\\t\\a\\x\n{{/}}')).toBe('A\ta\x00')
})

test('output edits stop at the current block boundary', () => {
  expect(parse('a {{#if 1}}b c {{bkspc}}{{/}} / d! e{{erase}}')).toBe('a b / d!')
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

test.each([
  ['a{{// note}}b', 'ab'],
  ['a{{// {{setvar::missing::1}} } }}b{{getvar::missing}}', 'abnull'],
  ['{{#each [1,2] as n}}{{slot::n}}{{// {{slot::n}}}}{{// row}}{{/each}}', '12'],
  ['{{#func f}}x{{// note}}{{/func}}{{call::f}}', 'x'],
  ['{{#pure}}{{// note}}{{/pure}}', '{{// note}}'],
  ['a{{// {{reverse::ab}}', 'a{{// ba'],
  ['{{#when::0}}{{// {{#if 1}} }}{{:else}}yes{{/when}}', 'yes'],
])('comments are removed without running their contents: %s', (text, expected) => {
  expect(risuChatParser(text, { runVar: true })).toBe(expected)
})
