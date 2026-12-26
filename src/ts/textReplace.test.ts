import { describe, expect, it } from 'vitest'
import { createRangeFinder, createReplacer, excerptRanges, replaceRanges } from './textReplace'

function replace(text: string, find: string, replacement: string, options = {}) {
  const ranges = createRangeFinder({ find, caseSensitive: true, protectMarkup: true, ...options })(text)
  return replaceRanges(text, ranges, replacement)
}

describe('replacing text', () => {
  it('treats both texts literally', () => {
    expect(replace('a.b axb a.b', 'a.b', '$&')).toBe('$& axb $&')
    expect(replace('Rose rose', 'Rose', 'Lily')).toBe('Lily rose')
    expect(replace('Rose rose', 'rose', 'Lily', { caseSensitive: false })).toBe('Lily Lily')
    expect(replace('text', '', 'x')).toBe('text')
  })

  it('leaves tags alone but replaces the prose between them', () => {
    const text =
      '<rose class="rose">rose</rose><style>.rose{}</style><!-- rose -->{{#if {{rose}}}}rose{{/if}}{{inlayed::rose}} rose'
    expect(replace(text, 'rose', 'lily')).toBe(
      '<rose class="rose">lily</rose><style>.rose{}</style><!-- rose -->{{#if {{rose}}}}lily{{/if}}{{inlayed::rose}} lily',
    )
    expect(replace(text, 'rose', 'lily', { protectMarkup: false })).not.toContain('rose')
  })

  it('does not take unclosed braces and comparisons for tags', () => {
    expect(replace('1 < rose {{ rose', 'rose', 'lily')).toBe('1 < lily {{ lily')
  })

  it('finds a match right after one that touches a tag', () => {
    expect(replace('{{aa}}aa', 'aa', 'b')).toBe('{{aa}}b')
  })
})

it('elides the text between distant matches in an excerpt', () => {
  const text = `${'a'.repeat(100)}X${'b'.repeat(10)}X${'c'.repeat(100)}X${'d'.repeat(100)}`
  const ranges = createRangeFinder({ find: 'X', caseSensitive: true, protectMarkup: true })(text)
  const parts = excerptRanges(text, ranges, 3)
  expect(parts.filter(part => part.match).map(part => part.text)).toEqual(['X', 'X', 'X'])
  expect(parts.map(part => part.text).join('')).toMatch(/^… a+Xb+Xc+… c+Xd+…$/)
})

describe('createReplacer', () => {
  const options = { caseSensitive: false, regex: false }

  it('replaces literally and tells a text without matches apart', () => {
    const replacer = createReplacer({ ...options, find: 'a.', replacement: '$&' })
    expect(replacer('A.b a.')).toBe('$&b $&')
    expect(replacer('ab')).toBeNull()
    expect(createReplacer({ ...options, find: 'a', replacement: 'b', caseSensitive: true })('A')).toBeNull()
  })

  it('expands groups in regular expressions and rejects invalid ones', () => {
    const regex = { ...options, regex: true }
    expect(createReplacer({ ...regex, find: '^(\\w+)_(\\w+)$', replacement: '$2_$1' })('cat_happy')).toBe('happy_cat')
    expect(createReplacer({ ...regex, find: '^', replacement: 'cat_' })('happy')).toBe('cat_happy')
    expect(() => createReplacer({ ...regex, find: '(', replacement: '' })).toThrow()
  })
})
