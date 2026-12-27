import { ToolError } from './toolError'
import type { ToolArgs } from './types'

const MAX_ELEMENTS = 5
const MAX_HTML = 3000
const MAX_STYLES = 40

// Reads the chat area only, so the settings screens and their keys stay out of reach.
export function readDom({ selector, styles }: ToolArgs) {
  if (typeof selector !== 'string' || !Array.isArray(styles) || styles.length > MAX_STYLES) {
    throw new ToolError('Invalid tool arguments')
  }
  const root = document.querySelector('.risu-local-stack')
  if (!root) throw new ToolError('The chat is not on screen')
  const found = root.querySelectorAll(selector)
  const elements = Array.from(found)
    .slice(0, MAX_ELEMENTS)
    .map(element => {
      const { x, y, width, height } = element.getBoundingClientRect()
      const computed = getComputedStyle(element)
      const html = element.outerHTML.replace(/data:[\w/+.-]+;base64,[\w+/=]+/g, 'data:…')
      return {
        message: element.closest('[data-chat-index]')?.getAttribute('data-chat-index') ?? undefined,
        rect: [x, y, width, height].map(Math.round),
        styles: Object.fromEntries(styles.map(name => [name, computed.getPropertyValue(String(name))])),
        html: html.slice(0, MAX_HTML),
        htmlLength: html.length > MAX_HTML ? html.length : undefined,
      }
    })
  return JSON.stringify({ count: found.length, viewport: [innerWidth, innerHeight], elements })
}
