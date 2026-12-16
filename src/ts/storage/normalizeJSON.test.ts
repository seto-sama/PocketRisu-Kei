import { describe, expect, test } from 'vitest'
import { normalizeJSON } from './normalizeJSON'

describe('normalizeJSON path-based cycle detection', () => {
    test('shared (non-circular) object appearing twice survives in both places', () => {
        const shared = { key: 'apiKey', type: 'string' }
        const result = normalizeJSON({ a: [shared], b: [shared] })
        expect(result).toEqual({
            a: [{ key: 'apiKey', type: 'string' }],
            b: [{ key: 'apiKey', type: 'string' }],
        })
    })

    test('real circular reference is replaced with null without infinite loop', () => {
        const o: Record<string, unknown> = {}
        o.self = o
        const result = normalizeJSON(o)
        expect(result).toEqual({ self: null })
    })
})
