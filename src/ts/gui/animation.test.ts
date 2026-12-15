import { describe, expect, it, vi } from 'vitest'
import { getAnimationDuration } from './animation'

const { db } = vi.hoisted(() => ({ db: {} as { animationDurationMultiplier?: unknown } }))
vi.mock('../storage/database.svelte', () => ({ getDatabase: () => db }))

describe('UI animation duration multiplier', () => {
    it.each([
        [undefined, 1],
        [0.5, 0.5],
        [-1, 0],
        [3, 2],
        [NaN, 1],
        ['0.5', 1],
    ])('scales durations by %s as %s', (value, expected) => {
        db.animationDurationMultiplier = value
        expect(getAnimationDuration(150)).toBe(150 * expected)
    })
})
