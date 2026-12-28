import { describe, expect, it } from 'vitest'
import { formatHex, parseColor } from './color'

describe('picker colors', () => {
  it('keeps every stored hex color unchanged through the sliders', () => {
    const levels = ['00', '01', '33', '80', 'cc', 'fe', 'ff']
    const hexes = levels.flatMap(r => levels.flatMap(g => levels.map(b => `#${r}${g}${b}`)))
    expect(hexes.map(hex => formatHex(parseColor(hex)!))).toEqual(hexes)
  })

  it('drops the alpha digits only when opaque', () => {
    expect(formatHex(parseColor('#11223344')!)).toBe('#11223344')
    expect(formatHex(parseColor('#112233ff')!)).toBe('#112233')
  })

  it.each([
    ['#a13', '#aa1133'],
    ['rgba(155, 27, 48, 0.5)', '#9b1b3080'],
    ['rgb(60% 0% 20%)', '#990033'],
    ['hsl(350deg, 70%, 36%)', '#9c1c31'],
    ['oklch(62.8% 0.2577 29.23)', '#ff0000'],
  ])('parses %s', (text, hex) => {
    expect(formatHex(parseColor(text)!)).toBe(hex)
  })

  it.each([
    '',
    '#12345',
    'rgb(1 2)',
    'hsl(1e999 50% 50%)',
    'hsl(0.5turn 50% 50%)',
    'rgba(255, , 0, 0.5)',
    'rgba(255, 0, 0, %)',
  ])('rejects %j', text => {
    expect(parseColor(text)).toBeUndefined()
  })

  it.each(['#ff0000', 'rgba(255, 0, 0)', 'rgba(255, 0, 0,)'])('keeps the previous alpha for %s', text => {
    expect(formatHex(parseColor(text, parseColor('#11223380'))!)).toBe('#ff000080')
  })

  it('keeps the hue for greys and the chroma for black and white', () => {
    const previous = { hue: 107, chroma: 80, lightness: 50, alpha: 100 }
    const grey = parseColor('#808080', previous)!
    expect(grey.hue).toBe(107)
    expect(grey.chroma).toBeCloseTo(0)
    expect(parseColor('#000', previous)).toMatchObject({ hue: 107, chroma: 80 })
    expect(parseColor('#fff', previous)).toMatchObject({ hue: 107, chroma: 80 })
  })
})
