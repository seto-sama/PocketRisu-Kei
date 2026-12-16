import { escapeHtml } from '../util/html.ts'

// Code rides URI-encoded in an attribute, so markdown and quote styling pass it through untouched.
export const codePlaceholderPattern = /<pre-hljs-placeholder lang="([^"]*)" code="([^"]*)"><\/pre-hljs-placeholder>/g

export function codePlaceholder(lang: string, code: string) {
    return `<pre-hljs-placeholder lang="${escapeHtml(lang)}" code="${encodeURIComponent(code)}"></pre-hljs-placeholder>`
}
