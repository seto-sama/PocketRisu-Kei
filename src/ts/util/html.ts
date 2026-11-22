const htmlEscapes: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }

export function escapeHtml(text: string) {
    return text.replace(/[&<>"]/g, char => htmlEscapes[char])
}
