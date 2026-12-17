import { expect, it } from 'vitest'
import { resolveLocalFontSelection } from './fontSelection'

const families = [
  { family: 'SUIT Variable', variableWeight: true },
  { family: 'DIN 2014', variableWeight: false },
  { family: 'Example Thin', variableWeight: false },
]

it.each([
  ['SUIT Variable 700', '"SUIT Variable"', 700],
  ['SUIT Variable 475, sans-serif', '"SUIT Variable", sans-serif', 475],
  ['suit variable', '"SUIT Variable"', null],
  ['DIN 2014', '"DIN 2014"', null],
  ['Example Thin', '"Example Thin"', null],
  ['DIN 2014 600', 'DIN 2014 600', null],
  ['Unknown Font 700', 'Unknown Font 700', null],
  ['SUIT Variable 950', 'SUIT Variable 950', null],
] as const)('resolves local font %s', (input, family, weight) => {
  expect(resolveLocalFontSelection(input, families)).toEqual({ family, weight })
})
