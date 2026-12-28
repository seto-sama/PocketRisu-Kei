import { htmlTagPattern } from '../../shared/html.mjs'
import { findCbsClose } from './parser/cbsTags'

interface FindOptions {
  find: string
  caseSensitive: boolean
  protectMarkup: boolean
}
interface TextRange {
  start: number
  end: number
}

const markupStart = new RegExp(
  String.raw`<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?</\1\s*>|${htmlTagPattern.source}|\{\{`,
  'gi',
)

function markupRanges(text: string): TextRange[] {
  const ranges: TextRange[] = []
  const pattern = new RegExp(markupStart)
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    if (match[0] === '{{') {
      const close = findCbsClose(text, match.index)
      if (close < 0) continue
      pattern.lastIndex = close + 2
    }
    ranges.push({ start: match.index, end: pattern.lastIndex })
  }
  return ranges
}

export const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export function createRangeFinder({ find, caseSensitive, protectMarkup }: FindOptions) {
  const pattern = new RegExp(escapeRegExp(find), caseSensitive ? 'gu' : 'giu')
  return (text: string): TextRange[] => {
    if (!find) return []
    const ranges: TextRange[] = []
    let markup: TextRange[] | undefined
    let next = 0
    for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
      const range = { start: match.index, end: pattern.lastIndex }
      if (protectMarkup) {
        markup ??= markupRanges(text)
        while (markup[next]?.end <= range.start) next++
        if (markup[next]?.start < range.end) {
          pattern.lastIndex = markup[next].end
          continue
        }
      }
      ranges.push(range)
    }
    return ranges
  }
}

export function replaceRanges(text: string, ranges: TextRange[], replacement: string): string {
  let result = ''
  let copiedUntil = 0
  for (const { start, end } of ranges) {
    result += text.slice(copiedUntil, start) + replacement
    copiedUntil = end
  }
  return result + text.slice(copiedUntil)
}

export const stripMarkup = (text: string) => replaceRanges(text, markupRanges(text), ' ')

interface ReplacerOptions {
  find: string
  replacement: string
  caseSensitive: boolean
  regex: boolean
}

/** Returns null for a text without matches. Throws when the regular expression is invalid. */
export function createReplacer({ find, replacement, caseSensitive, regex }: ReplacerOptions) {
  const pattern = new RegExp(regex ? find : escapeRegExp(find), caseSensitive ? 'gu' : 'giu')
  return (text: string): string | null => {
    if (text.search(pattern) < 0) return null
    return regex ? text.replace(pattern, replacement) : text.replace(pattern, () => replacement)
  }
}

const contextLength = 40

export function excerptRanges(text: string, ranges: TextRange[], limit: number): { text: string; match: boolean }[] {
  const parts: { text: string; match: boolean }[] = []
  let shownUntil = 0
  for (const { start, end } of ranges.slice(0, limit)) {
    const lead = shownUntil ? contextLength : 0
    const gap = text.slice(shownUntil, start)
    const elided = gap.length > lead + contextLength
    parts.push({ text: elided ? `${gap.slice(0, lead)}… ${gap.slice(-contextLength)}` : gap, match: false })
    parts.push({ text: text.slice(start, end), match: true })
    shownUntil = end
  }
  const tail = text.slice(shownUntil, shownUntil + contextLength)
  parts.push({ text: shownUntil + tail.length < text.length ? `${tail}…` : tail, match: false })
  return parts
}
