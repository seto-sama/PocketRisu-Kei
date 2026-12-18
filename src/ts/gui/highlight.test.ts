import { describe, expect, it } from 'vitest'
import { getCBSHighlightRanges } from './highlight'

describe('getCBSHighlightRanges', () => {
  it('marks decorators and deprecated placeholders', () => {
    const ranges = getCBSHighlightRanges('@@depth 4 <char>')
    expect(ranges).toContainEqual([[0, '@@depth'.length], 'decorator'])
    expect(ranges).toContainEqual([[10, 16], 'deprecated'])
  })

  it('assigns nested opening braces to the nested token', () => {
    const text = '{{#if {{? {{getglobalvar::toggle_model}}=3}}}}'
    const ranges = getCBSHighlightRanges(text)
    expect(ranges).toEqual(
      expect.arrayContaining([
        [[0, 6], 'cbsnest1'],
        [[6, 10], 'cbsnest2'],
        [[10, 40], 'cbsnest3'],
        [[40, 44], 'cbsnest2'],
        [[44, 46], 'cbsnest1'],
      ]),
    )
  })
})
