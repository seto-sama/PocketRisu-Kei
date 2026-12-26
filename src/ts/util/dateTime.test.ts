import { afterEach, expect, test, vi } from 'vitest'
import { formatRelative, formatTimestamp, toDateTimeInput } from './dateTime'

afterEach(() => vi.useRealTimers())

test.each([
  [0, '12:05:09 AM'],
  [12, '12:05:09 PM'],
  [15, '3:05:09 PM'],
])('formats hour %i on a 12-hour clock', (hour, clock) => {
  expect(formatTimestamp(new Date(2026, 0, 2, hour, 5, 9).getTime()).replace(/\s/g, ' ')).toBe(`2026-01-02 ${clock}`)
})

test('shows a dash instead of throwing on an invalid time', () => {
  expect(formatTimestamp(NaN)).toBe('—')
  expect(formatRelative(NaN)).toBe('—')
})

test.each([
  [0, 'now'],
  [59, '59 seconds ago'],
  [60, '1 minute ago'],
  [2 * 3_600, '2 hours ago'],
  [6 * 86_400, '6 days ago'],
  [15 * 86_400, '2 weeks ago'],
  [70 * 86_400, '2 months ago'],
  [800 * 86_400, '2 years ago'],
  [-3 * 3_600, 'in 3 hours'],
])('describes %i seconds ago in its largest whole unit', (seconds, expected) => {
  vi.useFakeTimers({ now: 1_800_000_000_000 })
  expect(formatRelative(Date.now() - seconds * 1000)).toBe(expected)
})

test('writes a local time that parses back to the same minute', () => {
  const time = new Date(2026, 0, 2, 0, 5).getTime()
  expect(toDateTimeInput(time)).toBe('2026-01-02T00:05')
  expect(new Date(toDateTimeInput(time)).getTime()).toBe(time)
})
