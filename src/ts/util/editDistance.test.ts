import { expect, it } from 'vitest'
import { editDistance } from './editDistance'

it('agrees with unrestricted Levenshtein distance up to each cutoff', () => {
    // All binary strings through length four, including the empty string.
    const inputs = Array.from({ length: 31 }, (_, i) => (i + 1).toString(2).slice(1))
    for (const a of inputs) {
        for (const b of inputs) {
            const distance = editDistance(a, b)
            for (let cutoff = 0; cutoff <= 4; cutoff++) {
                const actual = editDistance(a, b, cutoff)
                expect(actual, JSON.stringify({ a, b, cutoff })).toBe(Math.min(distance, cutoff + 1))
            }
        }
    }
})
