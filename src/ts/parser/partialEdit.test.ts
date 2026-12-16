import { describe, expect, it } from 'vitest'
import { findAllOriginalRangesFromText as findRanges } from './partialEdit'

describe('partial edit fuzzy matching', () => {
    const source = 'abcdefgh'.repeat(50)

    it('rejects unrelated long selections', () => {
        expect(findRanges(source.repeat(50), 'q'.repeat(400))).toEqual([])
    })

    it('allows bigram fallback when the true distance exceeds the threshold', () => {
        const selection = 'x'.repeat(90) + source.slice(90)
        expect(findRanges(source, selection)[0].method).toBe('bigram')
    })
})

it('returns one exact match per line in document order', () => {
    const matches = findRanges('alpha alpha\nbeta\nalpha', 'alpha')
    expect(matches.map(match => match.start)).toEqual([0, 17])
})
