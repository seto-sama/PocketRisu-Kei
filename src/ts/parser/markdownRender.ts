import markdownit, { type MarkdownIt, type Token } from 'markdown-it'
import hljs from 'highlight.js/lib/core'
import type { LanguageFn } from 'highlight.js'
import 'highlight.js/styles/atom-one-dark.min.css'
import katex from 'katex'
import { DBState } from '../stores.svelte'
import { escapeHtml } from '../util/html'
import { htmlTagPattern, opensHtmlElement } from '../../../shared/html.mjs'
import { allowAttachedText } from './attachedTextMarkdown'
import { risuUnescape } from './cbsCore'
import { codePlaceholder, codePlaceholderPattern } from './codePlaceholder'

const markdownItOptions = {
    html: true,
    breaks: true,
    linkify: false,
    typographer: true,
    // Sentinels let quote styling find smart quotes after rendering.
    quotes: '\u{E9b0}\u{E9b1}\u{E9b2}\u{E9b3}',
}

const md = markdownit(markdownItOptions)
const mdHighlight = markdownit(markdownItOptions)
for (const instance of [md, mdHighlight]) {
    instance.disable(['code'])
    allowAttachedText(instance)
}

const renderFence = mdHighlight.renderer.rules.fence!
mdHighlight.renderer.rules.fence = (tokens, idx, options, env, self) => {
    const lang = mdHighlight.utils.unescapeAll(tokens[idx].info).trim().split(/\s+/)[0]
    return lang ? codePlaceholder(lang, tokens[idx].content) + '\n' : renderFence(tokens, idx, options, env, self)
}

const quoteBlockEndingRegex = /[\p{P}\p{S}]$/u
const quoteBracketEndingRegex = /[\p{Ps}\p{Pe}]$/u
// Trailing tags, whitespace and closing quotes don't decide how a quote ends.
const quoteTailRegex = /(?:<[^>]+>|[\s\uE9b1\uE9b3"'’”」』»》])+$/u
const blockquoteBreakPlaceholder = '\uE9B4'
const BLOCKQUOTE_MARK = 'blockquote'
export const QUOTE_BLOCK_SELECTOR = `mark[risu-mark^="${BLOCKQUOTE_MARK}"]`
const cornerBracketStyles = [
    { regex: /「(.+?)」/gs, open: '「', close: '」', mark: `${BLOCKQUOTE_MARK}2` },
    { regex: /『(.+?)』/gs, open: '『', close: '』', mark: 'cornerbracket2' },
    { regex: /«(.+?)»/gs, open: '«', close: '»', mark: 'cornerbracket2' },
    { regex: /《(.+?)》/gs, open: '《', close: '》', mark: 'cornerbracket2' },
] as const

export function shouldRenderAsBlockquote(content: string) {
    const ending = content.replace(quoteTailRegex, '')
    return quoteBlockEndingRegex.test(ending) && !quoteBracketEndingRegex.test(ending)
}

function renderMarkedText(open: string, content: string, close: string, mark: string) {
    const trailingPlaceholder = mark.startsWith(BLOCKQUOTE_MARK) ? blockquoteBreakPlaceholder : ''
    return `<mark risu-mark="${mark}">${open}${content}${close}</mark>${trailingPlaceholder}`
}

// markdown-it balances quote sentinels; depth tracking preserves nested quotes.
function findQuoteClose(text: string, start: number) {
    const open = text[start]
    const close = String.fromCharCode(open.charCodeAt(0) + 1)
    let depth = 0
    for (let i = start; i < text.length; i++) {
        if (text[i] === open) depth++
        else if (text[i] === close && --depth === 0) return i
    }
    return -1
}

// Delay custom quote substitution until all styling passes finish.
function markQuoteSentinel(sentinel: string) {
    const index = sentinel.charCodeAt(0) - 0xe9b0
    return index % 2 ? sentinel + '</mark>' : `<mark risu-mark="quote${2 - index / 2}">${sentinel}`
}
const markQuoteSentinels = (text: string) => text.replace(/[\uE9b0-\uE9b3]/gu, markQuoteSentinel)

function styleQuotePairs(text: string) {
    const openers = /[\uE9b0\uE9b2]/g
    let result = ''
    let copied = 0
    for (let match; (match = openers.exec(text));) {
        const start = match.index
        const end = findQuoteClose(text, start)
        if (end < 0) continue
        const content = text.slice(start + 1, end)
        const kind = text[start] === '\uE9b0' ? 2 : 1
        // Only the outermost quote may become a block; nested ones stay inline.
        const mark = shouldRenderAsBlockquote(content) ? `${BLOCKQUOTE_MARK}${kind}` : `quote${kind}`
        result +=
            text.slice(copied, start) + renderMarkedText(text[start], markQuoteSentinels(content), text[end], mark)
        copied = openers.lastIndex = end + 1
    }
    return result + text.slice(copied)
}

function applyCornerBracketStyling(text: string) {
    if (!/[「『«《]/u.test(text)) return text
    for (const style of cornerBracketStyles) {
        text = text.replace(style.regex, (_full, content) => {
            return renderMarkedText(style.open, content, style.close, style.mark)
        })
    }
    return text
}

const standaloneOrderedListMarker = /^([ \t]{0,3}\d{1,9})\.([ \t]*)$/
const fencedCodeOpening = /^[ \t]{0,3}(`{3,}|~{3,})/

function escapeStandaloneOrderedListMarkers(markdown: string) {
    if (!/^[ \t]{0,3}\d{1,9}\.[ \t]*\r?$/m.test(markdown)) return markdown
    let fenceCharacter = ''
    let fenceLength = 0

    return markdown
        .split('\n')
        .map(line => {
            const carriageReturn = line.endsWith('\r') ? '\r' : ''
            const content = carriageReturn ? line.slice(0, -1) : line

            if (fenceCharacter) {
                const fencedCodeClosing = new RegExp(`^[ \\t]{0,3}${fenceCharacter}{${fenceLength},}[ \\t]*$`)
                if (fencedCodeClosing.test(content)) {
                    fenceCharacter = ''
                    fenceLength = 0
                }
                return line
            }

            const opening = content.match(fencedCodeOpening)
            if (opening) {
                fenceCharacter = opening[1][0]
                fenceLength = opening[1].length
                return line
            }

            return content.replace(standaloneOrderedListMarker, '$1\\.$2') + carriageReturn
        })
        .join('\n')
}

const htmlTagLine = /^[ \t]{0,3}<\/?[A-Za-z]/
const htmlTagLineInText = new RegExp(htmlTagLine.source, 'm')
const rawContentHtmlBlock = /^[ \t]{0,3}<(?:script|pre|style|textarea)(?=[\s/>]|$)/i

const htmlTags = new RegExp(htmlTagPattern.source, 'g')

function htmlNestingChange(line: string) {
    let change = 0
    htmlTags.lastIndex = 0
    for (let match; (match = htmlTags.exec(line));) {
        const [, closing, tagName, attributes] = match
        change += closing ? -1 : Number(opensHtmlElement(tagName, attributes))
    }
    return change
}

// Blank lines inside nested HTML break enclosing Markdown lists and quotes.
// Reuse probe tokens to avoid parsing twice.
function separateTextAfterClosedHtml(md: MarkdownIt, markdown: string): { source: string; tokens?: Token[] } {
    if (!htmlTagLineInText.test(markdown)) return { source: markdown }
    // Match markdown-it's line normalization so token maps align.
    const lines = markdown.split(/\r\n?|\n/)
    const splitAfter = new Set<number>()
    const tokens = md.parse(markdown, {})
    for (const token of tokens) {
        if (token.type !== 'html_block' || token.level !== 0 || !token.map) continue
        const [start, end] = token.map
        if (!htmlTagLine.test(lines[start]) || rawContentHtmlBlock.test(lines[start])) continue
        let depth = 0
        for (let line = start; line < end - 1; line++) {
            depth = Math.max(0, depth + htmlNestingChange(lines[line]))
            if (depth === 0 && htmlTagLine.test(lines[line]) && lines[line + 1].trim() !== '') {
                splitAfter.add(line)
            }
        }
    }
    if (splitAfter.size === 0) return { source: markdown, tokens }
    return { source: lines.flatMap((line, index) => (splitAfter.has(index) ? [line, ''] : [line])).join('\n') }
}

const defaultQuotes = ['“', '”', '‘', '’']
const straightenQuotes = (text: string) => text.replace(/[“”‘’]/g, quote => ('“”'.includes(quote) ? '"' : "'"))

function renderMath(source: string) {
    return source.replace(/\$\$(.*?)\$\$/gs, (match, content: string) => {
        try {
            const tex = content.replace(/[\uE9b8-\uE9bb]/gu, sentinel => '{}()'[sentinel.charCodeAt(0) - 0xe9b8])
            return katex.renderToString(tex, { displayMode: false, throwOnError: true, output: 'mathml' })
        } catch (error) {
            console.error('KaTeX render error:', error)
            return match
        }
    })
}

function renderMarkdown(md: MarkdownIt, data: string) {
    const quotes = DBState.db?.customQuotes ? (DBState.db.customQuotesData ?? defaultQuotes) : defaultQuotes
    // Straightened up front so the HTML probe parses exactly what gets rendered.
    const prepared = separateTextAfterClosedHtml(md, escapeStandaloneOrderedListMarkers(straightenQuotes(data)))
    const source = renderMath(prepared.source)
    let text = risuUnescape(
        prepared.tokens && source === prepared.source
            ? md.renderer.render(prepared.tokens, md.options, {})
            : md.render(straightenQuotes(source)),
    )

    if (!DBState.db?.unformatQuotes) {
        if (DBState.db?.cornerBracketStyling) text = applyCornerBracketStyling(text)
        text = DBState.db?.blockquoteStyling ? styleQuotePairs(text) : markQuoteSentinels(text)
    }
    // Styled block quotes swallow their following line break.
    return text
        .replace(/[\uE9b0-\uE9b3]/gu, sentinel => quotes[sentinel.charCodeAt(0) - 0xe9b0])
        .replace(/\uE9B4(?:[ \t]*<br\s*\/?>\s*\n?)?/gu, '')
}

export function renderChatMarkdown(data: string) {
    return renderMarkdown(md, data)
}

const highlightLanguages: Record<string, () => Promise<{ default: LanguageFn }>> = {
    bash: () => import('highlight.js/lib/languages/bash'),
    cpp: () => import('highlight.js/lib/languages/cpp'),
    csharp: () => import('highlight.js/lib/languages/csharp'),
    css: () => import('highlight.js/lib/languages/css'),
    dart: () => import('highlight.js/lib/languages/dart'),
    java: () => import('highlight.js/lib/languages/java'),
    javascript: () => import('highlight.js/lib/languages/javascript'),
    json: () => import('highlight.js/lib/languages/json'),
    lua: () => import('highlight.js/lib/languages/lua'),
    markdown: () => import('highlight.js/lib/languages/markdown'),
    plaintext: () => import('highlight.js/lib/languages/plaintext'),
    python: () => import('highlight.js/lib/languages/python'),
    rust: () => import('highlight.js/lib/languages/rust'),
    shell: () => import('highlight.js/lib/languages/shell'),
    typescript: () => import('highlight.js/lib/languages/typescript'),
    xml: () => import('highlight.js/lib/languages/xml'),
    yaml: () => import('highlight.js/lib/languages/yaml'),
}
const highlightLanguageAliases: Record<string, string> = {
    c: 'cpp',
    cs: 'csharp',
    html: 'xml',
    svg: 'xml',
    js: 'javascript',
    jsx: 'javascript',
    md: 'markdown',
    py: 'python',
    ts: 'typescript',
    tsx: 'typescript',
    txt: 'plaintext',
    vtt: 'plaintext',
}

async function highlightCode(lang: string, code: string) {
    const language = highlightLanguageAliases[lang] ?? lang
    const loadLanguage = Object.hasOwn(highlightLanguages, language) ? highlightLanguages[language] : null
    if (!loadLanguage) {
        return `<pre><code>${escapeHtml(code)}</code></pre>`
    }
    if (!hljs.getLanguage(language)) {
        hljs.registerLanguage(language, (await loadLanguage()).default)
    }
    return `<pre class="hljs"><code>${hljs.highlight(code, { language, ignoreIllegals: true }).value}</code></pre>`
}

export async function renderHighlightableMarkdown(data: string) {
    const rendered = renderMarkdown(mdHighlight, data)
    const highlighted: string[] = []
    for (const [, lang, encoded] of rendered.matchAll(codePlaceholderPattern)) {
        const code = risuUnescape(decodeURIComponent(encoded))
        highlighted.push(await highlightCode(lang, code).catch(() => `<pre><code>${escapeHtml(code)}</code></pre>`))
    }
    let index = 0
    return rendered.replace(codePlaceholderPattern, () => highlighted[index++])
}

export function applyMarkdownToNode(node: Node) {
    if (node.nodeType === Node.TEXT_NODE) {
        const text = node.textContent
        if (text) {
            const markdown = renderMarkdown(md, text)
            if (markdown !== text) {
                const span = node.ownerDocument.createElement('span')
                span.innerHTML = markdown

                const parentStyle = (node.parentNode as HTMLElement)?.style
                if (parentStyle) {
                    for (let i = 0; i < parentStyle.length; i++) {
                        span.style.setProperty(parentStyle[i], parentStyle.getPropertyValue(parentStyle[i]))
                    }
                }
                ;(node as Text).replaceWith(span)
                return
            }
        }
    } else {
        for (const child of node.childNodes) {
            applyMarkdownToNode(child)
        }
    }
}
