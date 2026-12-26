import type { matcherArg } from '../cbs.ts'
import type { CbsParserEnv } from './cbsCore.ts'
import { parseArray, risuEscape } from './cbsValues.ts'

export function legacyBlockMatcher(text: string) {
  const end = text.indexOf('\n')
  if (end < 0) return null
  const [name, state] = text.slice(0, end).split(' ', 2)
  if (name !== 'if') return null
  return ['', '0', '-1'].includes(state) ? '' : text.slice(end + 1).trim()
}

export type CbsBlock =
  | { type: 'ignore' | 'parse' | 'ifpure' | 'pure' | 'pure-display' | 'normalize' }
  | { type: 'when'; truthy: boolean; keep?: boolean }
  | { type: 'escape'; keep: boolean }
  | { type: 'each'; spec: string }
  | { type: 'function'; name: string }

const isTruthy = (value: string) => value === 'true' || value === '1'

const trueCondition = /^[^ ]* (?:1|true)(?: |$)/

export function blockStartMatcher(p1: string, matcherArg: matcherArg, env: CbsParserEnv): CbsBlock | null {
  if (p1.startsWith('#if')) {
    if (!trueCondition.test(p1)) return { type: 'ignore' }
    return { type: p1.startsWith('#if_pure') ? 'ifpure' : 'parse' }
  }
  if (p1.startsWith('#when::')) {
    const chat = (key: string) => matcherArg.variableOverrides?.chat?.[key] ?? env.getChatVar(key)
    const global = (key: string) => matcherArg.variableOverrides?.global?.[key] ?? env.getGlobalChatVar(key)
    const parts = p1.slice(7).split('::')
    function evaluate(op: string, value: string) {
      switch (op) {
        case 'not':
          return !isTruthy(value)
        case 'and':
          return isTruthy(parts.pop()) && isTruthy(value)
        case 'or':
          return isTruthy(parts.pop()) || isTruthy(value)
        case 'var':
          return isTruthy(chat(value))
        case 'toggle':
          return isTruthy(global('toggle_' + value))
        case 'is':
        case 'isnot':
        case 'vis':
        case 'visnot':
        case 'tis':
        case 'tisnot': {
          const key = parts.pop()
          const left = op.startsWith('v') ? chat(key) : op.startsWith('t') ? global('toggle_' + key) : key
          return op.endsWith('not') ? left !== value : left === value
        }
        case '>':
          return parseFloat(parts.pop()) > parseFloat(value)
        case '<':
          return parseFloat(parts.pop()) < parseFloat(value)
        case '>=':
          return parseFloat(parts.pop()) >= parseFloat(value)
        case '<=':
          return parseFloat(parts.pop()) <= parseFloat(value)
        default:
          return isTruthy(value)
      }
    }
    let mode = ''
    let value = parts.pop()
    while (parts.length) {
      const op = parts.pop()
      if (op === 'keep' || op === 'legacy') mode = op
      else value = evaluate(op, value) ? '1' : '0'
    }
    const truthy = isTruthy(value)
    if (mode === 'legacy') return { type: truthy ? 'parse' : 'ignore' }
    return { type: 'when', truthy, keep: mode === 'keep' }
  }
  if (p1.startsWith('#when')) return { type: 'when', truthy: p1.startsWith('#when ') && trueCondition.test(p1) }
  if (p1 === '#pure') return { type: 'pure' }
  if (p1 === '#pure_display' || p1 === '#puredisplay') return { type: 'pure-display' }
  if (p1 === '#code') return { type: 'normalize' }
  if (p1.startsWith('#escape')) return { type: 'escape', keep: p1.slice(7).trim() === '::keep' }
  if (p1.startsWith('#each')) return { type: 'each', spec: p1.slice(5).trim() }
  if (p1.startsWith('#func')) {
    const name = p1.split(' ', 2)[1]
    if (name !== undefined) return { type: 'function', name }
  }
  return null
}

function trimLines(text: string) {
  return text.trim().replace(/\n[^\S\n]+/g, '\n')
}

/** Index just past the comment opened at `start`, or -1. Records unclosed tags so they are never scanned twice. */
export function commentEnd(text: string, start: number, unclosed: Set<number>): number {
  if (unclosed.has(start)) return -1
  const open = [start]
  const braces = /\{\{|\}\}/g
  braces.lastIndex = start + 2
  for (let match; (match = braces.exec(text));) {
    if (match[0] === '{{') open.push(match.index)
    else {
      open.pop()
      if (!open.length) return braces.lastIndex
    }
  }
  for (const index of open) unclosed.add(index)
  return -1
}

export type LoopToken = {
  type: 'open' | 'tag' | 'close' | 'slot' | 'end'
  text: string
  end: number
  tag?: string
  skip?: number
  command?: { name: string; args: string[] }
}
export type EachLoop = { tokens: LoopToken[]; items: unknown[]; row: number; index: number }
export type EachRows = Generator<string | EachLoop, string>

// Only fixed tag prefixes can be paired ahead of time.
function loopTokens(body: string, slot: string): LoopToken[] | null {
  if (body.includes('#}') || body.endsWith('#') || body.includes('{{#each')) return null
  const tokens: LoopToken[] = []
  const stack: (string | LoopToken)[] = []
  const pattern = /\{\{(?:([^{}]*)\}\})?|\}\}|[{}]/g
  let start = 0
  for (let match; (match = pattern.exec(body));) {
    const raw = match[0]
    if (raw.length === 1) return null
    const type = raw === slot ? 'slot' : raw === '{{' ? 'open' : raw === '}}' ? 'close' : 'tag'
    const token: LoopToken = { type, text: body.slice(start, match.index), end: pattern.lastIndex, tag: match[1] }
    tokens.push(token)
    start = token.end
    if (type === 'slot') continue
    if (type === 'open') {
      const prefix = body.slice(start).match(/^(?:#if|#when|\? |[a-z0-9_]+:)/i)?.[0]
      if (!prefix) return null
      stack.push(prefix)
      continue
    }
    const name = token.tag ?? stack.pop()
    if (typeof name !== 'string') return null
    if (name.startsWith('#') || (name.startsWith(':') && name !== ':else')) stack.push(token)
    else if (name.startsWith('/') && !name.startsWith('//')) {
      const block = stack.pop()
      if (typeof block !== 'object') return null
      block.skip = tokens.length
    }
  }
  if (stack.length) return null
  tokens.push({ type: 'end', text: body.slice(start), end: body.length })
  return tokens
}

export function parseEachSpec(spec: string) {
  const keep = spec.startsWith('::keep ')
  let source = keep ? spec.slice(7).trim() : spec
  if (source.startsWith('as ')) source = source.slice(3).trim()
  const separator = source.includes(' as ') ? ' as ' : ' '
  const split = source.lastIndexOf(separator)
  const list = source.slice(0, Math.max(split, 0))
  // An unset variable has no rows.
  const items = split < 0 || list === 'null' ? [] : parseArray(list)
  const name = source.slice(split + separator.length).trim()
  return { spec, items, name, keep }
}

export function expandEach({ items, name, keep }: ReturnType<typeof parseEachSpec>, body: string, rest: string) {
  if (!items.length) return ''
  if (!keep) body = trimLines(body)
  if (!/[{}#]/.test(body)) return body.repeat(items.length)
  const slot = `{{slot::${name}}}`
  const parts = body.split(slot, 3)
  const substitute = parts.length > 1

  // Braces and # can join adjacent delimiters. $ has special replaceAll semantics.
  const stable =
    !substitute || items.every(v => Number.isFinite(v) || (typeof v === 'string' && v && !/[{}#$]/.test(v)))
  if (stable && parts.length === 2 && !/[{}#]/.test(parts[0] + parts[1])) {
    const [before, after] = parts
    const text = before + items.join(after + before) + after
    return keep ? text : text.trim()
  }
  const trim = substitute && !keep
  const replay =
    stable &&
    items.length > 1 &&
    !/[{}]/.test(name) &&
    (!trim || (!/^\s/.test(String(items[0])) && !/\s$/.test(String(items.at(-1)))))
  const tokens = replay ? loopTokens(body, slot) : null
  return expandRows(body, substitute ? slot : null, items, rest, trim && !tokens, tokens)
}

function* expandRows(
  body: string,
  slot: string | null,
  items: unknown[],
  rest: string,
  trim: boolean,
  tokens: LoopToken[] | null,
): EachRows {
  let start = 0
  let source = body
  if (tokens) {
    const loop = { tokens, items, row: 0, index: 0 }
    yield loop
    if (loop.row === items.length) return rest
    // An output edit synthesized another each. Resume just after its closing tag.
    start = loop.row
    source = body.slice(tokens[loop.index - 1].end)
  }
  // Trim only the outer edges, carrying trailing whitespace to the next nonempty row.
  let started = false
  let trailing = ''
  for (let i = start; i < items.length; i++) {
    const item = items[i]
    let text = slot ? source.replaceAll(slot, typeof item === 'string' ? item : JSON.stringify(item)) : source
    source = body
    if (!trim) {
      yield text
      continue
    }
    if (!started) text = text.trimStart()
    const content = text.trimEnd()
    if (content) {
      yield trailing + content
      started = true
      trailing = ''
    }
    trailing += text.slice(content.length)
  }
  return rest
}

/** Drops the line break next to a standalone :else line and, unless keep is set, the blank outer lines. */
export function trimWhenBranch(text: string, keep: boolean, side?: 'before-else' | 'after-else'): string {
  if (!text.includes('\n')) return text
  const lines = text.split('\n')
  let start = side === 'after-else' && !lines[0].trim() ? 1 : 0
  let end = side === 'before-else' && !lines.at(-1).trim() ? lines.length - 1 : lines.length
  if (!keep) {
    while (start < end && !lines[start].trim()) start++
    while (start < end && !lines[end - 1].trim()) end--
  }
  return lines.slice(start, end).join('\n')
}

const codeEscapes: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', x: '\x00' }

export function blockEndMatcher(p1: string, block: Exclude<CbsBlock, { type: 'each' | 'function' | 'when' }>): string {
  switch (block.type) {
    case 'ignore':
      return ''
    case 'pure':
      return p1.trim()
    case 'pure-display':
      return p1.trim().replaceAll('{{', '\\{\\{').replaceAll('}}', '\\}\\}')
    case 'parse':
      return trimLines(p1)
    case 'ifpure':
      return p1
    case 'normalize': {
      return p1
        .trim()
        .replace(/[\n\t]/g, '')
        .replace(/\\u([0-9A-Fa-f]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
        .replace(/\\(.)/g, (_, char) => codeEscapes[char] ?? char)
    }
    case 'escape':
      return risuEscape(block.keep ? p1 : p1.trim())
  }
}
