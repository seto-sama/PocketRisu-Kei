import type { MarkdownIt, StateCore, Token } from 'markdown-it'

const letterRegex = /\p{L}/u
const cjkRegex = /[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u
const isLetter = (code: number) => letterRegex.test(String.fromCodePoint(code))
const isCjk = (code: number) => cjkRegex.test(String.fromCodePoint(code))

function codePointBefore(text: string, index: number) {
    if (index <= 0) return 0x20
    const low = text.charCodeAt(index - 1)
    return low >= 0xdc00 && low <= 0xdfff && index >= 2 ? text.codePointAt(index - 2)! : low
}

const ASTERISK = 0x2a
const QUOTE_TEST_RE = /['"]/
const QUOTE_RE = /['"]/g
const APOSTROPHE = '’'
const MAX_OPENERS = 1000

type QuoteKind = 'single' | 'double'
type QuoteOpener = {
    tokenIdx: number
    contentPos: number
    kind: QuoteKind
    level: number
    prevSameQuoteIdx: number
}
type Replacements = Record<number, Record<number, string>>

export function allowAttachedText(md: MarkdownIt): void {
    const { isMdAsciiPunct, isPunctCharCode, isWhiteSpace } = md.utils
    const isPunct = (code: number) => isMdAsciiPunct(code) || isPunctCharCode(code)

    md.inline.State = class extends md.inline.State {
        scanDelims(start: number, canSplitWord: boolean) {
            const scanned = super.scanDelims(start, canSplitWord)
            if (this.src.charCodeAt(start) !== ASTERISK || (scanned.can_open && scanned.can_close)) return scanned
            const before = codePointBefore(this.src, start)
            const end = start + scanned.length
            const after = end < this.posMax ? this.src.codePointAt(end)! : 0x20
            if (!scanned.can_close && isPunct(before) && isLetter(after)) scanned.can_close = true
            if (!scanned.can_open && isPunct(after) && isLetter(before)) scanned.can_open = true
            return scanned
        }
    }

    // Based on markdown-it 15 smartquotes (MIT), with attached-text handling.
    const truncateStack = (stack: QuoteOpener[], heads: Record<QuoteKind, number>, length: number) => {
        while (stack.length > length) {
            const item = stack.pop()!
            heads[item.kind] = item.prevSameQuoteIdx
        }
    }
    const addReplacement = (replacements: Replacements, tokenIdx: number, pos: number, ch: string) => {
        ;(replacements[tokenIdx] ??= {})[pos] = ch
    }
    const adjacentChar = (tokens: Token[], from: number, step: 1 | -1) => {
        for (let j = from + step; j >= 0 && j < tokens.length; j += step) {
            const { type, content } = tokens[j]
            if (type === 'softbreak' || type === 'hardbreak') break
            if (content) return step < 0 ? codePointBefore(content, content.length) : content.codePointAt(0)!
        }
        return 0x20
    }

    const processInlines = (tokens: Token[], state: StateCore) => {
        const stack: QuoteOpener[] = []
        const heads: Record<QuoteKind, number> = { single: -1, double: -1 }
        const replacements: Replacements = {}
        for (let i = 0; i < tokens.length; i++) {
            const token = tokens[i]
            const thisLevel = token.level
            let j: number
            for (j = stack.length - 1; j >= 0; j--) if (stack[j].level <= thisLevel) break
            truncateStack(stack, heads, j + 1)
            if (token.type !== 'text') continue
            const text = token.content
            for (const t of text.matchAll(QUOTE_RE)) {
                const isSingle = t[0] === "'"
                const kind: QuoteKind = isSingle ? 'single' : 'double'
                const pos = t.index + 1
                const lastChar = t.index > 0 ? codePointBefore(text, t.index) : adjacentChar(tokens, i, -1)
                const nextChar = pos < text.length ? text.codePointAt(pos)! : adjacentChar(tokens, i, 1)
                const isLastPunctChar = isPunct(lastChar)
                const isNextPunctChar = isPunct(nextChar)
                const isLastWhiteSpace = isWhiteSpace(lastChar)
                const isNextWhiteSpace = isWhiteSpace(nextChar)
                const head = heads[kind]
                const opener = stack[head]?.level === thisLevel ? stack[head] : undefined
                let canOpen = !isNextWhiteSpace && (!isNextPunctChar || isLastWhiteSpace || isLastPunctChar)
                let canClose = !isLastWhiteSpace && (!isLastPunctChar || isNextWhiteSpace || isNextPunctChar)
                // 1"" reads as inches, not a quote.
                if (!isSingle && nextChar === 0x22 && lastChar >= 0x30 && lastChar <= 0x39) canClose = canOpen = false
                if (!canClose && isLastPunctChar && opener && attachesToText(isSingle, nextChar))
                    [canOpen, canClose] = [false, true]
                if (canOpen && canClose) {
                    ;[canOpen, canClose] = attachesToText(isSingle, lastChar, nextChar)
                        ? [!opener, !!opener]
                        : [isLastPunctChar, isNextPunctChar]
                }
                if (canClose && opener) {
                    const quotes = state.md.options.quotes
                    const [openQuote, closeQuote] = isSingle ? [quotes[2], quotes[3]] : [quotes[0], quotes[1]]
                    addReplacement(replacements, i, t.index, closeQuote)
                    addReplacement(replacements, opener.tokenIdx, opener.contentPos, openQuote)
                    truncateStack(stack, heads, head)
                } else if (canOpen) {
                    if (stack.length >= MAX_OPENERS) return
                    stack.push({ tokenIdx: i, contentPos: t.index, kind, level: thisLevel, prevSameQuoteIdx: head })
                    heads[kind] = stack.length - 1
                } else if (isSingle) addReplacement(replacements, i, t.index, APOSTROPHE)
            }
        }
        for (const [index, edits] of Object.entries(replacements)) {
            const token = tokens[Number(index)]
            token.content = token.content.replace(QUOTE_RE, (quote, pos: number) => edits[pos] ?? quote)
        }
    }

    md.core.ruler.at('smartquotes', state => {
        if (!state.md.options.typographer) return
        for (let blkIdx = state.tokens.length - 1; blkIdx >= 0; blkIdx--) {
            const token = state.tokens[blkIdx]
            if (token.type !== 'inline' || !QUOTE_TEST_RE.test(token.content)) continue
            processInlines(token.children!, state)
        }
    })
}

// Preserve non-CJK apostrophes.
function attachesToText(isSingle: boolean, ...touchingChars: number[]) {
    if (!touchingChars.every(isLetter)) return false
    return !isSingle || touchingChars.some(isCjk)
}
