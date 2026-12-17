export const htmlTagPattern = /<(\/?)([A-Za-z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/

const voidHtmlElements = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
])

export function opensHtmlElement(tagName, attributes) {
  return !/\/\s*$/.test(attributes) && !voidHtmlElements.has(tagName.toLowerCase())
}
