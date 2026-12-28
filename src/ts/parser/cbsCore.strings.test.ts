import * as fc from 'fast-check'
import { expect, test } from 'vitest'
import { cbs, echoVariableNames, validCBSArgProp } from './__testCbsHelpers'
import { risuChatParser } from './cbsParser'

echoVariableNames()

const validCBSArgPropLong = validCBSArgProp.filter(s => s.length > 1)
const quickParse = (op: string, ...args: (string | number)[]) => risuChatParser(cbs(op, ...args.map(String)))

test('startswith, endswith, contains', () => {
  fc.assert(
    fc.property(validCBSArgPropLong, validCBSArgPropLong, (a, b) => {
      fc.pre(!a.includes(b))
      expect(quickParse('startsWith', a, a.slice(0, -1))).toBe('1')
      expect(quickParse('startsWith', a, b)).toBe('0')
      expect(quickParse('endsWith', a, a.slice(-1))).toBe('1')
      expect(quickParse('endsWith', a, b)).toBe('0')
      expect(quickParse('contains', a, a.slice(0, -1))).toBe('1')
      expect(quickParse('contains', a, a.slice(-1))).toBe('1')
      expect(quickParse('contains', a, a)).toBe('1')
      expect(quickParse('contains', a, b)).toBe('0')
    }),
  )
})

test('unicodeencode', () => {
  fc.assert(
    fc.property(
      validCBSArgProp.filter(a => a.length > 0),
      fc.nat(),
      (a, indexSeed) => {
        const index = indexSeed % a.length
        expect(quickParse('unicodeencode', a, index)).toBe(String(a.charCodeAt(index)))
      },
    ),
  )
})

test('unicodedecode, u', () => {
  fc.assert(
    fc.property(fc.integer(), a => {
      expect(quickParse('unicodedecode', a)).toBe(String.fromCharCode(a))
      expect(quickParse('u', a.toString(16))).toBe(String.fromCharCode(a))
    }),
  )
})

test('date does not read tokens inside inserted names', () => {
  const april = new Date(2026, 3, 15, 15, 4, 5).getTime()
  expect(quickParse('date', 'MMMM MMM A', april)).toBe('April Apr PM')
  expect(quickParse('date', 'YYYY-MM-DD dddd hh:mm:ss', april)).toBe('2026-04-15 Wednesday 03:04:05')
})
