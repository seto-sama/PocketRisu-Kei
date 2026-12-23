import { escapeHtml } from 'src/ts/util/html'

interface HtmlBlock {
  key: string
  html: string
}

export interface RenderedBody {
  html: string
  stableBlocks?: HtmlBlock[]
  tail?: string
}

export interface StableMarkdownSplit {
  stableBlocks: string[]
  tail: string
}

export function createOccurrenceKey() {
  const counts = new Map<string, number>()
  return (text: string) => {
    const occurrence = counts.get(text) ?? 0
    counts.set(text, occurrence + 1)
    return `${occurrence}:${text}`
  }
}

export function translationPreview(html: string): RenderedBody {
  const template = document.createElement('template')
  template.innerHTML = html
  const key = createOccurrenceKey()
  const stableBlocks = Array.from(template.content.childNodes, node => {
    const html = node instanceof Element ? node.outerHTML : node instanceof Text ? escapeHtml(node.data) : ''
    return { key: key(html), html }
  })
  return { html, stableBlocks, tail: '' }
}

const blankLineBoundary = /\r?\n[\t ]*\r?\n+/g
const unsafeBlockLine = /^(?:[\t ]{4}|[\t ]{0,3}(?:```|~~~|>|[-+*][\t ]|\d{1,9}\.[\t ]|<[!/?A-Za-z]|\[[^\]]+\]:))/
const stableHtmlBlockTags = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'details',
  'dialog',
  'div',
  'fieldset',
  'figure',
  'footer',
  'form',
  'header',
  'main',
  'nav',
  'ol',
  'pre',
  'script',
  'section',
  'style',
  'table',
  'ul',
])
const rawClosingPatterns = new Map<string, RegExp>()
const nestedTagPatterns = new Map<string, RegExp>()

function getReusablePattern(cache: Map<string, RegExp>, tag: string, source: string) {
  let pattern = cache.get(tag)
  if (!pattern) {
    pattern = new RegExp(source, 'ig')
    cache.set(tag, pattern)
  }
  pattern.lastIndex = 0
  return pattern
}

function includeTrailingWhitespace(source: string, end: number) {
  const trailing = source.slice(end).match(/^[\t ]*(?:\r?\n)*/)?.[0] ?? ''
  return end + trailing.length
}

function findCompleteHtmlBlockEnd(source: string, start: number): number | null {
  const rest = source.slice(start)
  const opening = rest.match(/^[\t \r\n]*<([A-Za-z][\w:-]*)\b[^>]*>/)
  if (!opening) return null
  const tag = opening[1].toLowerCase()
  if (!stableHtmlBlockTags.has(tag)) return null
  const openingEnd = start + opening[0].length
  if (opening[0].endsWith('/>')) return includeTrailingWhitespace(source, openingEnd)

  // Style/script contents are raw text, so tag-like strings must not affect nesting.
  if (tag === 'style' || tag === 'script') {
    const closingPattern = getReusablePattern(rawClosingPatterns, tag, `</${tag}\\s*>`)
    closingPattern.lastIndex = openingEnd
    const closing = closingPattern.exec(source)
    return closing ? includeTrailingWhitespace(source, closing.index + closing[0].length) : null
  }
  const tagPattern = getReusablePattern(nestedTagPatterns, tag, `<(/?)${tag}\\b[^>]*>`)
  tagPattern.lastIndex = openingEnd
  let depth = 1
  for (let match = tagPattern.exec(source); match; match = tagPattern.exec(source)) {
    if (match[1]) depth -= 1
    else if (!match[0].endsWith('/>')) depth += 1
    if (depth === 0) return includeTrailingWhitespace(source, match.index + match[0].length)
  }
  return null
}

function findCompleteCbsBlockEnd(source: string, start: number): number | null {
  const leadingLength = source.slice(start).match(/^[\t \r\n]*/)?.[0].length ?? 0
  const contentStart = start + leadingLength
  if (!source.startsWith('{{#when::', contentStart)) return null
  const tokenPattern = /{{#when::|{{\/when}}/g
  tokenPattern.lastIndex = contentStart
  let depth = 0
  for (let match = tokenPattern.exec(source); match; match = tokenPattern.exec(source)) {
    if (match[0] === '{{#when::') depth += 1
    else depth -= 1
    if (depth === 0) return includeTrailingWhitespace(source, match.index + match[0].length)
  }
  return null
}

function findCompleteStructuredBlockEnd(source: string, start: number) {
  return findCompleteHtmlBlockEnd(source, start) ?? findCompleteCbsBlockEnd(source, start)
}

function shouldDeferStructuredTail(source: string) {
  const content = source.trimStart()
  if (/^{{#when::/.test(content)) return true
  const tag = content.match(/^<([A-Za-z][\w:-]*)\b/)?.[1]?.toLowerCase()
  return tag ? stableHtmlBlockTags.has(tag) : false
}

// Later input can extend complex Markdown or define references, so keep it in the mutable tail.
export function splitStableMarkdownBlocks(source: string): StableMarkdownSplit {
  const stableBlocks: string[] = []
  let blockStart = 0
  while (blockStart < source.length) {
    const structuredEnd = findCompleteStructuredBlockEnd(source, blockStart)
    if (structuredEnd !== null) {
      stableBlocks.push(source.slice(blockStart, structuredEnd))
      blockStart = structuredEnd
      continue
    }
    blankLineBoundary.lastIndex = blockStart
    const match = blankLineBoundary.exec(source)
    if (!match) break
    const blockEnd = match.index + match[0].length
    const block = source.slice(blockStart, blockEnd)
    if (!isStableMarkdownBlock(block)) break
    stableBlocks.push(block)
    blockStart = blockEnd
  }
  return {
    stableBlocks,
    tail: source.slice(blockStart),
  }
}

function isStableMarkdownBlock(source: string) {
  const content = source.trim()
  if (!content) return false
  if (/[<>`|{}]/.test(content) || content.includes('$$') || content.includes('{{')) return false
  // Later reference definitions can reinterpret bracketed text, so keep it mutable.
  if (content.includes('[') || content.includes(']')) return false
  return !content.split(/\r?\n/).some(line => unsafeBlockLine.test(line))
}

export class StreamingMarkdownBlockRenderer {
  private contextKey = ''
  private stableBlocks: (HtmlBlock & { source: string })[] = []
  private stableHtml = ''
  private key = createOccurrenceKey()

  reset() {
    this.contextKey = ''
    this.stableBlocks = []
    this.stableHtml = ''
    this.key = createOccurrenceKey()
  }

  async render(source: string, contextKey: string, parse: (source: string) => Promise<string>) {
    if (this.contextKey !== contextKey) {
      this.reset()
      this.contextKey = contextKey
    }
    const split = splitStableMarkdownBlocks(source)
    const changed = this.stableBlocks.findIndex((block, i) => block.source !== split.stableBlocks[i])
    if (changed !== -1) {
      this.stableBlocks.length = changed
      this.stableHtml = this.stableBlocks.map(block => block.html).join('')
      this.key = createOccurrenceKey()
      for (const block of this.stableBlocks) this.key(block.html)
    }
    for (const source of split.stableBlocks.slice(this.stableBlocks.length)) {
      const html = await parse(source)
      this.stableBlocks.push({ source, html, key: this.key(html) })
      this.stableHtml += html
    }
    const tail = split.tail && !shouldDeferStructuredTail(split.tail) ? await parse(split.tail) : ''
    return { stableBlocks: [...this.stableBlocks], tail, html: this.stableHtml + tail }
  }
}
