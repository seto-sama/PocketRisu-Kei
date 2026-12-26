export const DEFAULT_COMPOSER_MENU_HIDDEN = ['open:chatList', 'open:reroll']

// Unavailable items keep their place; new ones follow their default predecessor.
export function completeMenuOrder(stored: string[], defaults: readonly string[]): string[] {
  const order = [...stored]
  defaults.forEach((key, index) => {
    if (!order.includes(key)) order.splice(index ? order.indexOf(defaults[index - 1]) + 1 : 0, 0, key)
  })
  return order
}
