export const htmlTagPattern = /<(\/?)([A-Za-z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/

const voidHtmlElements = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr',
])

export function opensHtmlElement(tagName: string, attributes: string) {
    return !/\/\s*$/.test(attributes) && !voidHtmlElements.has(tagName.toLowerCase())
}

const htmlEscapes: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }

export function escapeHtml(text: string) {
    return text.replace(/[&<>"]/g, char => htmlEscapes[char])
}
