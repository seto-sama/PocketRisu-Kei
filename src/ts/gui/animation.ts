import { getDatabase } from '../storage/database.svelte'

export function getAnimationDuration(milliseconds: number): number {
  return milliseconds * getDatabase().animationDurationMultiplier
}

export function updateAnimationDurationMultiplier() {
  document.documentElement.style.setProperty(
    '--risu-animation-duration-multiplier',
    String(getDatabase().animationDurationMultiplier),
  )
}
