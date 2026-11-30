import { getDatabase } from "../storage/database.svelte";

export function normalizeAnimationDurationMultiplier(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value)
        ? Math.min(2, Math.max(0, value))
        : 1;
}

export function getAnimationDuration(milliseconds: number): number {
    return milliseconds * normalizeAnimationDurationMultiplier(getDatabase().animationDurationMultiplier);
}

export function updateAnimationDurationMultiplier() {
    document.documentElement.style.setProperty(
        '--risu-animation-duration-multiplier',
        String(normalizeAnimationDurationMultiplier(getDatabase().animationDurationMultiplier)),
    );
}
