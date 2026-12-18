import { describe, expect, test } from 'vitest'
import { normalizeJSON } from './normalizeJSON'

describe('normalizeJSON path-based cycle detection', () => {
  test('real circular reference is replaced with null without infinite loop', () => {
    const o: Record<string, unknown> = {}
    o.self = o
    const result = normalizeJSON(o)
    expect(result).toEqual({ self: null })
  })
})
