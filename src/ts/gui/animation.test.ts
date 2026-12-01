import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAnimationDuration, updateAnimationDurationMultiplier } from './animation';

const { db } = vi.hoisted(() => ({ db: {} as { animationDurationMultiplier?: unknown } }));
vi.mock('../storage/database.svelte', () => ({ getDatabase: () => db }));

afterEach(() => {
    document.documentElement.style.removeProperty('--risu-animation-duration-multiplier');
});

describe('UI animation duration multiplier', () => {
    it.each([
        [undefined, 1], [0, 0], [0.5, 0.5], [1, 1], [2, 2],
        [-1, 0], [3, 2], [NaN, 1], [Infinity, 1], [null, 1], ['0.5', 1],
    ])('applies %s to both CSS and drag animations', (value, expected) => {
        db.animationDurationMultiplier = value;
        updateAnimationDurationMultiplier();

        expect(document.documentElement.style.getPropertyValue('--risu-animation-duration-multiplier')).toBe(String(expected));
        expect(getAnimationDuration(150)).toBe(150 * expected);
    });
});
