export const DEFAULT_TEXT_BORDER_COLOR = '#000000'
export const DEFAULT_TEXT_SCREEN_COLOR = '#121212'

export function getTextOutlineStyle(color = DEFAULT_TEXT_BORDER_COLOR): string {
  return `--risu-chat-text-stroke: max(2px, 0.1em) ${color};`
}

// Appending `80` like upstream breaks colors that already carry an alpha.
export function getTextScreenBackground(color = DEFAULT_TEXT_SCREEN_COLOR): string {
  return `color-mix(in srgb, ${color} 50%, transparent)`
}
