import { expect, test } from 'vitest'
import './__testCbsHelpers'
import { risuChatParser as parse } from './cbsParser'

test('range excludes the end and accepts fractional steps', () => {
  expect(parse('{{range::[1,2.5,0.5]}}')).toBe('["1","1.5","2"]')
})

test.each(['[1,4,0]', '[1,4,-1]', '[1e20,1e21,1]', '[1e999]'])('range rejects non-progressing %s', range => {
  expect(parse(`{{range::${range}}}`)).toBe('[]')
})

test('nested loops resume after empty rows and accept the legacy slot syntax', () => {
  const rows = '{{#each::keep {{getvar::rows}} as row}}[{{#each {{slot::row}} n}}{{slot::n}}{{/}}]\n{{/}}'
  const chat = { rows: '[[1,2],[],[3,4]]' }
  expect(parse(rows + '{{? 2+2}}', { variableOverrides: { chat } })).toBe('[12]\n[]\n[34]\n4')
})

test('inner loops can reference both slots and preserve whitespace', () => {
  const pairs = '{{#each::keep [3,4] as y}}  {{slot::x}}{{slot::y}}\n{{/}}'
  expect(parse(`{{#each::keep [1,2] as x}}${pairs}{{/}}`)).toBe('  13\n  14\n  23\n  24\n')
})

test('outer substitution also replaces references inside a loop with the same slot name', () => {
  expect(parse('{{#each [7,8] as a}}{{#each [1,2] as a}}{{slot::a}}{{/}}{{/}}')).toBe('7788')
})

test('loops without slots still evaluate each iteration', () => {
  const step = '{{settempvar::i::{{? {{tempvar::i}}+1}}}}{{tempvar::i}}'
  expect(parse(`{{settempvar::i::0}}{{#each [1,2,3] as n}}${step}{{/}}`)).toBe('123')
})

test('delimiters can span iterations or the text after the loop', () => {
  expect(parse('{{#each ["{","","{? 3+4}"] as x}}{{slot::x}}{{/}}}')).toBe('7')
})

test('slot values can supply whole tags, command names and argument separators', () => {
  const chat = { parts: JSON.stringify(['{{reverse::ab}}', '{{', 'reverse::cd', '}}']) }
  expect(parse('{{#each {{getvar::parts}} as s}}{{slot::s}}{{/}}', { variableOverrides: { chat } })).toBe('badc')
  expect(parse('{{#each ["reverse::ab","? 2*3"] as s}}{{{{slot::s}}}}{{/}}')).toBe('ba6')
})

test('a nested loop created by an output edit resumes at the remaining text', () => {
  const nested = '{{#if {{erase}}#each [7,8] as b}}{{slot::b}}{{/}}'
  expect(parse(`{{#each [2,3] as a}}L${nested}R{{slot::a}}{{/}}`)).toBe('L78R2L78R3')
})

test('function definitions capture the current row and return from the call', () => {
  const body = '{{#func f}}{{return::{{slot::x}}}}ignored{{/}}'
  expect(parse(`{{#each [2,3] as x}}${body}{{/}}{{call::f}}!`)).toBe('3!')
})

test('only the outer edges of the expansion are trimmed', () => {
  expect(parse('{{#each [" "," a "," "," b "," "] as x}} {{slot::x}} {{/}}')).toBe('a   b')
})

test('an unset variable has no rows', () => {
  expect(parse('a{{#each {{getvar::missing}} as v}}[{{slot::v}}]{{/each}}b')).toBe('ab')
})
