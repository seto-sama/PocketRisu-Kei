import markdownit, { type MarkdownIt } from 'markdown-it'
import hljs from 'highlight.js/lib/core'
import type { LanguageFn } from 'highlight.js'
import 'highlight.js/styles/atom-one-dark.min.css'
import katex from 'katex'
import { DBState } from '../stores.svelte'
import { escapeHtml, htmlTagPattern, opensHtmlElement } from '../util/html'
import { allowAttachedText } from './attachedTextMarkdown'
import { risuUnescape } from './cbsCore'

const markdownItOptions = {
    html: true,
    breaks: true,
    linkify: false,
    typographer: true,
    // Sentinels let quote styling find smart quotes after rendering.
    quotes: '\u{E9b0}\u{E9b1}\u{E9b2}\u{E9b3}',
}

const md = markdownit(markdownItOptions)
const mdHighlight = markdownit({
    highlight: function (str, lang) {
        if(lang){
            return `<pre-hljs-placeholder lang="${lang}">`+ str +'</pre-hljs-placeholder>';
        }
        return ''
    },
    ...markdownItOptions
})

md.disable(['code'])
mdHighlight.disable(['code'])
allowAttachedText(md)
allowAttachedText(mdHighlight)

const quoteBlockEndingRegex = /[\p{P}\p{S}]$/u
const quoteBracketEndingRegex = /[\p{Ps}\p{Pe}]$/u
const quoteClosingCharsRegex = /[\uE9b1\uE9b3"'’”」』»》]+$/u
const blockquoteBreakPlaceholder = '\uE9B4'
const cornerBracketStyles = [
    { regex: /「(.+?)」/gs, open: '「', close: '」', mark: 'blockquote2' },
    { regex: /『(.+?)』/gs, open: '『', close: '』', mark: 'cornerbracket2' },
    { regex: /«(.+?)»/gs, open: '«', close: '»', mark: 'cornerbracket2' },
    { regex: /《(.+?)》/gs, open: '《', close: '》', mark: 'cornerbracket2' },
] as const

function shouldRenderAsBlockquote(content:string){
    const trimmed = content
        .replace(/(?:<[^>]+>\s*)+$/g, '')
        .trim()
        .replace(quoteClosingCharsRegex, '')
        .trim()
    return quoteBlockEndingRegex.test(trimmed) && !quoteBracketEndingRegex.test(trimmed)
}

function renderMarkedText(open:string, content:string, close:string, mark:string){
    const trailingPlaceholder = mark.startsWith('blockquote') ? blockquoteBreakPlaceholder : ''
    return `<mark risu-mark="${mark}">${open}${content}${close}</mark>${trailingPlaceholder}`
}

function removeBlockquoteBreakPlaceholders(text:string){
    if(!text.includes(blockquoteBreakPlaceholder)) return text
    return text.replace(/\uE9B4(?:[ \t]*<br\s*\/?>\s*\n?)?/gu, '')
}

function applyCornerBracketStyling(text:string){
    if(!/[「『«《]/u.test(text)) return text
    for(const style of cornerBracketStyles){
        text = text.replace(style.regex, (_full, content) => {
            return renderMarkedText(style.open, content, style.close, style.mark)
        })
    }
    return text
}

const standaloneOrderedListMarker = /^([ \t]{0,3}\d{1,9})\.([ \t]*)$/
const fencedCodeOpening = /^[ \t]{0,3}(`{3,}|~{3,})/

function escapeStandaloneOrderedListMarkers(markdown:string){
    if(!/^[ \t]{0,3}\d{1,9}\.[ \t]*\r?$/m.test(markdown)) return markdown
    let fenceCharacter = ''
    let fenceLength = 0

    return markdown.split('\n').map((line) => {
        const carriageReturn = line.endsWith('\r') ? '\r' : ''
        const content = carriageReturn ? line.slice(0, -1) : line

        if(fenceCharacter){
            const fencedCodeClosing = new RegExp(
                `^[ \\t]{0,3}${fenceCharacter}{${fenceLength},}[ \\t]*$`,
            )
            if(fencedCodeClosing.test(content)){
                fenceCharacter = ''
                fenceLength = 0
            }
            return line
        }

        const opening = content.match(fencedCodeOpening)
        if(opening){
            fenceCharacter = opening[1][0]
            fenceLength = opening[1].length
            return line
        }

        return content.replace(standaloneOrderedListMarker, '$1\\.$2') + carriageReturn
    }).join('\n')
}

const htmlTagLine = /^[ \t]{0,3}<\/?[A-Za-z]/
const htmlTagLineInText = new RegExp(htmlTagLine.source, 'm')
const rawContentHtmlBlock = /^[ \t]{0,3}<(?:script|pre|style|textarea)(?=[\s/>]|$)/i

function htmlNestingChange(line:string){
    let change = 0
    for(const [, closing, tagName, attributes] of line.matchAll(new RegExp(htmlTagPattern.source, 'g'))){
        if(closing) change -= 1
        else if(opensHtmlElement(tagName, attributes)) change += 1
    }
    return change
}

// End top-level HTML blocks before following Markdown; blank lines inside
// nested blocks would break their surrounding list or blockquote.
function separateTextAfterClosedHtml(md:MarkdownIt, markdown:string){
    if(!htmlTagLineInText.test(markdown)) return markdown
    const lines = markdown.split('\n')
    const splitAfter = new Set<number>()
    for(const token of md.parse(markdown, {})){
        if(token.type !== 'html_block' || token.level !== 0 || !token.map) continue
        const [start, end] = token.map
        if(!htmlTagLine.test(lines[start]) || rawContentHtmlBlock.test(lines[start])) continue
        let depth = 0
        for(let line = start; line < end - 1; line++){
            depth = Math.max(0, depth + htmlNestingChange(lines[line]))
            if(depth === 0 && htmlTagLine.test(lines[line]) && lines[line + 1].trim() !== ''){
                splitAfter.add(line)
            }
        }
    }
    if(splitAfter.size === 0) return markdown
    return lines.flatMap((line, index) => splitAfter.has(index) ? [line, ''] : [line]).join('\n')
}

function renderMarkdown(md:MarkdownIt, data:string){
    let quotes = ['“', '”', '‘', '’']
    if(DBState.db?.customQuotes){
        quotes = DBState.db.customQuotesData ?? quotes
    }
    data = escapeStandaloneOrderedListMarkers(data)
    data = separateTextAfterClosedHtml(md, data)
    data = data.replace(/\$\$(.*?)\$\$/gs, (
        match:string,
        content:string,
    ) => {

        try {
            content = content
                .replace(/\uE9b8/gu, '{')
                .replace(/\uE9b9/gu, '}')
                .replace(/\uE9ba/gu, '(')
                .replace(/\uE9bb/gu, ')')
            const rendered = katex.renderToString(content, {
                displayMode: false,
                throwOnError: true,
                output: 'mathml'
            })
            return rendered
        } catch (error) {
            console.error('KaTeX render error:', error)
            return match
        }
    })
    let text = risuUnescape(md.render(data.replace(/“|”/g, '"').replace(/‘|’/g, "'")))

    if(!DBState.db?.unformatQuotes && DBState.db?.cornerBracketStyling){
        text = applyCornerBracketStyling(text)
    }

    if(DBState.db?.unformatQuotes){
        text = text.replace(/\uE9b0/gu, quotes[0]).replace(/\uE9b1/gu, quotes[1])
        text = text.replace(/\uE9b2/gu, quotes[2]).replace(/\uE9b3/gu, quotes[3])
    }
    else if(DBState.db?.blockquoteStyling){
        text = text.replace(/\uE9b0(.+?)\uE9b1/gum, (full, content) => {
            const markType = shouldRenderAsBlockquote(content) ? 'blockquote2' : 'quote2'
            content = content.replace(/\uE9b2/gu, '<mark risu-mark="quote1">' + quotes[2]).replace(/\uE9b3/gu, quotes[3] + '</mark>')
            return renderMarkedText(quotes[0], content, quotes[1], markType)
        }).replace(/\uE9b2(.+?)\uE9b3/gum, (full, content) => {
            const markType = shouldRenderAsBlockquote(content) ? 'blockquote1' : 'quote1'
            return renderMarkedText(quotes[2], content, quotes[3], markType)
        })

        text = text.replace(/\uE9b0/gu,  quotes[0]).replace(/\uE9b1/gu, quotes[1])
        text = text.replace(/\uE9b2/gu, quotes[2]).replace(/\uE9b3/gu, quotes[3])

    }
    else{
        text = text.replace(/\uE9b0/gu, '<mark risu-mark="quote2">' + quotes[0]).replace(/\uE9b1/gu, quotes[1] + '</mark>')
        text = text.replace(/\uE9b2/gu, '<mark risu-mark="quote1">' + quotes[2]).replace(/\uE9b3/gu, quotes[3] + '</mark>')
    }

    text = removeBlockquoteBreakPlaceholders(text)

    return text
}

export function renderChatMarkdown(data:string){
    return renderMarkdown(md, data)
}

// Literal import paths let Vite bundle only the requested languages.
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
    c: 'cpp', cs: 'csharp', html: 'xml', svg: 'xml', js: 'javascript', jsx: 'javascript', md: 'markdown',
    py: 'python', ts: 'typescript', tsx: 'typescript', txt: 'plaintext', vtt: 'plaintext',
}

async function highlightCode(lang:string, code:string){
    const language = highlightLanguageAliases[lang] ?? lang
    const loadLanguage = Object.hasOwn(highlightLanguages, language) ? highlightLanguages[language] : null
    if(!loadLanguage){
        return `<pre><code>${escapeHtml(code)}</code></pre>`
    }
    if(!hljs.getLanguage(language)){
        hljs.registerLanguage(language, (await loadLanguage()).default)
    }
    return `<pre class="hljs"><code>${hljs.highlight(code, { language, ignoreIllegals: true }).value}</code></pre>`
}

export async function renderHighlightableMarkdown(data:string) {
    let rendered = renderMarkdown(mdHighlight, data)
    for(const [placeholder, lang, code] of rendered.matchAll(/<pre-hljs-placeholder lang="(.+?)">(.+?)<\/pre-hljs-placeholder>/gms)){
        try {
            const highlighted = await highlightCode(lang, code)
            rendered = rendered.replace(placeholder, () => highlighted)
        } catch {}
    }
    return rendered
}

export function applyMarkdownToNode(node: Node) {
    if (node.nodeType === Node.TEXT_NODE) {
        const text = node.textContent;
        if (text) {
            let markdown = renderMarkdown(md, text);
            if (markdown !== text) {
                const span = document.createElement('span');
                span.innerHTML = markdown;

                const parentStyle = (node.parentNode as HTMLElement)?.style;
                if(parentStyle){
                    for(let i=0;i<parentStyle.length;i++){
                        span.style.setProperty(parentStyle[i], parentStyle.getPropertyValue(parentStyle[i]))
                    }
                }
                (node as Text).replaceWith(span);
                return
            }
        }
    } else {
        for (const child of node.childNodes) {
            applyMarkdownToNode(child);
        }
    }
}
