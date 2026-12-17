import markdownit, { type StateBlock } from 'markdown-it'
import 'highlight.js/styles/atom-one-dark.min.css'
import katex from 'katex'
import { DBState } from '../stores.svelte'
import { escapeHtml } from '../util/html'
import { htmlTagPattern, opensHtmlElement } from '../../../shared/html.mjs'
import { allowAttachedText } from './attachedTextMarkdown'
import { risuUnescape } from './cbsCore'
import { codePlaceholder, codePlaceholderPattern } from './codePlaceholder'

const md = markdownit({
  html: true,
  breaks: true,
  linkify: false,
  typographer: true,
  // Sentinels let styleQuotes find smart quotes, then swap in the real characters.
  quotes: '\u{E9b0}\u{E9b1}\u{E9b2}\u{E9b3}',
})
md.disable('code')
allowAttachedText(md)

// Like quote sentinels, \uE9b6 marks only parsed text: raw HTML, attributes and code stay as written.
const renderText = md.renderer.rules.text!
md.renderer.rules.text = (...args) => renderText(...args).replace(/[「」『』«»《》]/g, '\uE9b6$&')

const renderFence = md.renderer.rules.fence!
md.renderer.rules.fence = (tokens, idx, options, env, self) => {
  const lang = env.highlight && md.utils.unescapeAll(tokens[idx].info).trim().split(/\s+/)[0]
  return lang ? codePlaceholder(lang, tokens[idx].content) + '\n' : renderFence(tokens, idx, options, env, self)
}

// The default padding only fits two digits, so longer numbers would stick out to the left.
md.renderer.rules.ordered_list_open = (tokens, idx, options, _env, self) => {
  const { level } = tokens[idx]
  let last = Number(tokens[idx].attrGet('start') ?? 1) - 1
  for (let i = idx + 1; tokens[i].level > level; i++) {
    if (tokens[i].type === 'list_item_open' && tokens[i].level === level + 1) last++
  }
  const digits = String(last).length
  if (digits > 2) tokens[idx].attrSet('style', `padding-inline-start: ${digits + 2}ch`)
  return self.renderToken(tokens, idx, options)
}

// Tags, parentheticals, whitespace and closing quotes don't decide how a quote ends.
const quoteEndingNoise = /<[^>]+>|[(（][^()（）]*[)）]|[\s\uE9b1\uE9b3\uE9b6"'’”」』»》]/g
const quoteBlockEnding = /(?![\p{Ps}\p{Pe}])[\p{P}\p{S}]$/u
export const QUOTE_BLOCK_SELECTOR = 'mark[risu-mark^="blockquote"]'
const quoteStyles: Record<string, { close: string; inline: string; block?: string }> = {
  '\uE9b0': { close: '\uE9b1', inline: 'quote2', block: 'blockquote2' },
  '\uE9b2': { close: '\uE9b3', inline: 'quote1', block: 'blockquote1' },
  '「': { close: '」', inline: 'cornerbracket2', block: 'blockquote2' },
  '『': { close: '』', inline: 'cornerbracket2' },
  '«': { close: '»', inline: 'cornerbracket2' },
  '《': { close: '》', inline: 'cornerbracket2' },
}
const quoteTokens = /[\uE9b0-\uE9b3]|\uE9b6[「」『』«»《》]/g
const defaultQuotes = ['“', '”', '‘', '’']

export function shouldRenderAsBlockquote(content: string) {
  return quoteBlockEnding.test(content.replace(quoteEndingNoise, ''))
}

const lineBreak = /<br\s*\/?>/i
function isAloneOnLine(html: string, start: number, end: number) {
  const rest = html.slice(0, start).split(lineBreak).at(-1)! + html.slice(end).split(lineBreak)[0]
  return !rest.replace(/<[^>]+>|\s/g, '')
}

function styleQuotes(html: string) {
  const db = DBState.db
  const openers: ((typeof quoteStyles)[string] & { start: number; smart: boolean })[] = []
  const pairs: ((typeof openers)[number] & { end: number })[] = []
  for (const { 0: token, index } of db?.unformatQuotes ? [] : html.matchAll(quoteTokens)) {
    const char = token.at(-1)!
    const smart = token === char
    if (!smart && !db?.cornerBracketStyling) continue
    if (quoteStyles[char]) openers.push({ ...quoteStyles[char], start: index, smart })
    else {
      // markdown-it already paired smart quotes, so a bracket may not close across one.
      const at = openers.findLastIndex(opener => opener.smart || opener.close === char)
      if (openers[at]?.close === char) pairs.push({ ...openers.splice(at)[0], end: index })
    }
  }
  const tags = new Map<number, string>()
  let outerStart = html.length
  // Reversed so outer quotes come first: only the outermost may become a block.
  for (const { start, end, smart, inline, block } of pairs.reverse()) {
    // Japanese dialogue omits the final period, so a bracket alone on its line counts too.
    const canBeBlock =
      end < outerStart &&
      (!smart || db?.blockquoteStyling) &&
      (shouldRenderAsBlockquote(html.slice(start, end)) || (!smart && isAloneOnLine(html, start, end + 2)))
    outerStart = Math.min(outerStart, start)
    const mark = (canBeBlock && block) || inline
    tags.set(start, `<mark risu-mark="${mark}">`)
    tags.set(end, mark === block ? '</mark>\uE9B4' : '</mark>')
  }
  const quotes = (db?.customQuotes && db.customQuotesData) || defaultQuotes
  const styled = html.replace(quoteTokens, (token, index) => {
    const char = token.at(-1)!
    const text = quotes[char.charCodeAt(0) - 0xe9b0] ?? char
    return quoteStyles[char] ? (tags.get(index) ?? '') + text : text + (tags.get(index) ?? '')
  })
  // Styled block quotes swallow their following line break.
  return styled.replace(/\uE9B4(?:[ \t]*<br\s*\/?>\s*\n?)?/g, '')
}

// Per paragraph, so an unclosed bracket can't pair with one further down.
const renderInline = md.renderer.renderInline
md.renderer.renderInline = function (...args) {
  return styleQuotes(risuUnescape(renderInline.apply(this, args)))
}

const htmlTagLine = /^[ \t]{0,3}<\/?[A-Za-z]/
const rawContentHtmlBlock = /^[ \t]{0,3}<(?:script|pre|style|textarea)(?=[\s/>]|$)/i
const htmlTags = new RegExp(htmlTagPattern.source, 'g')

function htmlNestingChange(line: string) {
  let change = 0
  for (const [, closing, tagName, attributes] of line.matchAll(htmlTags)) {
    change += closing ? -1 : Number(opensHtmlElement(tagName, attributes))
  }
  return change
}

const lineText = (state: StateBlock, line: number) => state.src.slice(state.bMarks[line], state.eMarks[line])
const isBareNumber = (state: StateBlock, line: number) =>
  /^\d{1,9}\.\s*$/.test(lineText(state, line).slice(state.tShift[line]))

// Top-level HTML ends where its tags close, so text right below it is parsed as Markdown.
function closedHtmlEnd(state: StateBlock, start: number, end: number) {
  const opening = lineText(state, start)
  if (state.level !== 0 || !htmlTagLine.test(opening) || rawContentHtmlBlock.test(opening)) return end
  let depth = 0
  for (let line = start; line < end && !state.isEmpty(line); line++) {
    const text = lineText(state, line)
    depth = Math.max(0, depth + htmlNestingChange(text))
    if (depth === 0 && htmlTagLine.test(text)) return line + 1
  }
  return end
}

const stockBlockRules = markdownit().block.ruler
function stockBlockRule(name: string) {
  stockBlockRules.enableOnly(name)
  return stockBlockRules.getRules('')[0]
}
const listRule = stockBlockRule('list')
const htmlBlockRule = stockBlockRule('html_block')

// `at` resets the blocks a rule may interrupt, so restate markdown-it's defaults.
const alt = ['paragraph', 'reference', 'blockquote']
// A line like `2024.` is text: it neither starts a list nor continues one.
md.block.ruler.at(
  'list',
  (state, start, end, silent) => !isBareNumber(state, start) && listRule(state, start, end, silent),
  { alt },
)
md.block.ruler.before('list', 'bare_number', (state, start, _end, silent) => silent && isBareNumber(state, start), {
  alt: ['list'],
})
md.block.ruler.at(
  'html_block',
  (state, start, end, silent) => htmlBlockRule(state, start, silent ? end : closedHtmlEnd(state, start, end), silent),
  { alt },
)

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

function renderMarkdown(data: string, highlight = false) {
  return risuUnescape(md.render(renderMath(straightenQuotes(data)), { highlight }))
}

export function renderChatMarkdown(data: string) {
  return renderMarkdown(data)
}

async function highlightCode(lang: string, code: string) {
  const { default: hljs } = await import('highlight.js/lib/common')
  if (!hljs.getLanguage(lang)) return `<pre><code>${escapeHtml(code)}</code></pre>`
  return `<pre class="hljs"><code>${hljs.highlight(code, { language: lang, ignoreIllegals: true }).value}</code></pre>`
}

export async function renderHighlightableMarkdown(data: string) {
  const rendered = renderMarkdown(data, true)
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
      const markdown = renderMarkdown(text)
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
