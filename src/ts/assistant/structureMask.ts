import { ToolError } from './toolError'

// Masks prose in CBS and Lua so an assistant sees only structure; unmask restores the original text locally.

export const placeholderPattern = /⟦([TV]\d+)⟧/g
// Longer digit runs may be phone numbers, dates or codes rather than values the structure depends on.
const safeLiteral = /^(?:-?\d{1,6}(?:\.\d{1,6})?|true|false|null|nil)$/
const blockNames = new Set([
  'if',
  'if_pure',
  'when',
  'each',
  'func',
  'pure',
  'pure_display',
  'puredisplay',
  'code',
  'escape',
])
const luaToken = /0[xX][\da-fA-F.]*(?:[pP][+-]?\d+)?|\d[\d.]*(?:[eE][+-]?\d+)?|[A-Za-z_]\w*|[\u0080-\uffff]+/g
const luaLanguageNames = new Set(
  (
    'and break do else elseif end false for function goto if in local nil not or repeat return then true until while self ' +
    '_G _VERSION _ENV assert collectgarbage dofile error getmetatable ipairs load loadfile next pairs pcall print rawequal ' +
    'rawget rawlen rawset require select setmetatable tonumber tostring type xpcall warn unpack ' +
    'coroutine create isyieldable resume running status wrap yield close ' +
    'string byte char dump find format gmatch gsub len lower match rep reverse sub upper pack packsize ' +
    'table concat insert move remove sort ' +
    'math abs acos asin atan ceil cos deg exp floor fmod huge log max maxinteger min mininteger modf pi rad random ' +
    'randomseed sin sqrt tan tointeger ult os clock date difftime getenv time utf8 charpattern codes codepoint offset'
  ).split(' '),
)
// CBS matches names case-insensitively, ignoring spaces, underscores and hyphens.
export const cbsNameKey = (name: string) => name.toLocaleLowerCase().replace(/[\s_-]/g, '')

const blockKeywords = new Set([
  'as',
  'and',
  'or',
  'not',
  'is',
  'isnot',
  'keep',
  'legacy',
  'vis',
  'tis',
  'var',
  'toggle',
  '>',
  '<',
  '>=',
  '<=',
  '==',
  '!=',
])

// Names outside the allowlists are masked, so a missing allowlist entry hides more rather than leaking.
export type MaskAllowlist = { cbsNames?: ReadonlySet<string>; luaNames?: ReadonlySet<string> }

export class MaskSession {
  private ids = new Map<string, string>()
  private originals = new Map<string, string>()
  private count = 0

  readonly allow: MaskAllowlist

  constructor(allow: MaskAllowlist = {}) {
    this.allow = allow
  }

  allowsCbs(name: string) {
    return !!this.allow.cbsNames?.has(cbsNameKey(name))
  }

  allowsLua(name: string) {
    return luaLanguageNames.has(name) || !!this.allow.luaNames?.has(name)
  }

  // Same text gets the same id everywhere, so a variable name stays linked across CBS and Lua.
  value(text: string): string {
    if (!text.trim() || safeLiteral.test(text)) return text
    let id = this.ids.get(text)
    if (!id) {
      id = `${/\s/.test(text) ? 'T' : 'V'}${++this.count}`
      this.ids.set(text, id)
      this.originals.set(id, text)
    }
    return `⟦${id}⟧`
  }

  original(id: string): string | undefined {
    return this.originals.get(id)
  }

  // Saved conversations still hold placeholders, so their mapping is saved with them.
  export(): StoredMask {
    return { entries: [...this.ids], count: this.count }
  }

  static restore(allow: MaskAllowlist, stored: StoredMask): MaskSession {
    const session = new MaskSession(allow)
    for (const [text, id] of stored.entries) {
      session.ids.set(text, id)
      session.originals.set(id, text)
    }
    session.count = stored.count
    return session
  }
}

export type StoredMask = { entries: [string, string][]; count: number }

export function maskCbs(session: MaskSession, text: string): string {
  let out = ''
  let i = 0
  while (i < text.length) {
    const open = text.indexOf('{{', i)
    const close = open < 0 ? -1 : findClose(text, open)
    if (close < 0) {
      out += maskProse(session, text.slice(i))
      break
    }
    out += maskProse(session, text.slice(i, open)) + '{{' + maskTag(session, text.slice(open + 2, close)) + '}}'
    i = close + 2
  }
  return out
}

export function maskLua(session: MaskSession, code: string): string {
  let out = ''
  let plain = 0
  let i = 0
  const emit = (bodyStart: number, bodyEnd: number, end: number) => {
    out +=
      maskLuaCode(session, code.slice(plain, bodyStart)) +
      maskCbs(session, code.slice(bodyStart, bodyEnd)) +
      code.slice(bodyEnd, end)
    plain = i = end
  }
  while (i < code.length) {
    const c = code[i]
    if (c === '-' && code[i + 1] === '-') {
      const long = longBracketAt(code, i + 2)
      if (long) {
        const close = code.indexOf(long.close, long.bodyStart)
        const bodyEnd = close < 0 ? code.length : close
        emit(long.bodyStart, bodyEnd, close < 0 ? bodyEnd : close + long.close.length)
      } else {
        const newline = code.indexOf('\n', i)
        emit(i + 2, newline < 0 ? code.length : newline, newline < 0 ? code.length : newline)
      }
    } else if (c === '"' || c === "'") {
      let j = i + 1
      while (j < code.length && code[j] !== c && code[j] !== '\n') {
        // `\z` skips the following whitespace, newlines included.
        if (code[j] === '\\' && code[j + 1] === 'z') j += 2 + /^\s*/.exec(code.slice(j + 2))![0].length
        // An escaped \r\n or \n\r is one line break that continues the string.
        else if (code[j] === '\\' && /^(?:\r\n|\n\r)/.test(code.slice(j + 1, j + 3))) j += 3
        else j += code[j] === '\\' ? 2 : 1
      }
      const bodyEnd = Math.min(j, code.length)
      emit(i + 1, bodyEnd, code[bodyEnd] === c ? bodyEnd + 1 : bodyEnd)
    } else if (c === '[' && longBracketAt(code, i)) {
      const long = longBracketAt(code, i)!
      const close = code.indexOf(long.close, long.bodyStart)
      const bodyEnd = close < 0 ? code.length : close
      emit(long.bodyStart, bodyEnd, close < 0 ? bodyEnd : close + long.close.length)
    } else {
      i++
    }
  }
  return out + maskLuaCode(session, code.slice(plain))
}

function maskLuaCode(session: MaskSession, code: string): string {
  return code.replace(luaToken, token => {
    const shown = /^\d/.test(token) ? !/^\d{7}/.test(token) : session.allowsLua(token)
    return shown ? token : session.value(token)
  })
}

export function unmask(session: MaskSession, text: string) {
  const unknown = new Set<string>()
  const restored = text.replace(placeholderPattern, (match, id: string) => {
    const original = session.original(id)
    if (original === undefined) {
      unknown.add(id)
      return match
    }
    return original
  })
  return { text: restored, unknown: [...unknown] }
}

function maskTag(session: MaskSession, inner: string): string {
  if (inner.startsWith('//')) return '//' + maskCbs(session, inner.slice(2))
  if (inner === ':else' || inner === '/') return inner
  if (inner.startsWith('/')) return blockNames.has(inner.slice(1)) ? inner : '/' + session.value(inner.slice(1))
  if (inner.startsWith('? ')) {
    return '? ' + mapParts(inner.slice(2), /[\s+\-*/%^()<>=!&|]+/y, part => maskCbs(session, part))
  }
  if (inner.startsWith('#')) {
    const head = /^#[\w-]*/.exec(inner)![0]
    const rest = inner.slice(head.length)
    const maskWord = (word: string) => (blockKeywords.has(word) ? word : maskCbs(session, word))
    const shownHead = blockNames.has(head.slice(1)) ? head : '#' + session.value(head.slice(1))
    return shownHead + mapParts(rest, rest.startsWith('::') ? /::/y : /\s+/y, maskWord)
  }
  const colon = inner.indexOf(':')
  const name = colon < 0 ? inner : inner.slice(0, colon)
  if (!session.allowsCbs(name)) {
    return colon < 0 ? maskProse(session, inner) : maskProse(session, name) + maskArgs(session, inner.slice(colon))
  }
  return colon < 0 ? inner : name + maskArgs(session, inner.slice(colon))
}

function maskArgs(session: MaskSession, args: string): string {
  return mapParts(args, args.startsWith('::') ? /::/y : /:/y, part => maskCbs(session, part))
}

function maskProse(session: MaskSession, text: string): string {
  return text.replace(/[^\n]+/g, line =>
    line
      .split(/(<(?:user|char|bot)>)/i)
      .map((part, k) =>
        k % 2
          ? part
          : part.replace(/^(\s*)([\s\S]*?)(\s*)$/, (_, lead, core, trail) => lead + session.value(core) + trail),
      )
      .join(''),
  )
}

// Splits on `separator` outside nested {{ }}, masks the parts and keeps the separators.
function mapParts(text: string, separator: RegExp, mask: (part: string) => string): string {
  let out = ''
  let depth = 0
  let start = 0
  for (let i = 0; i < text.length;) {
    if (text.startsWith('{{', i)) {
      depth++
      i += 2
    } else if (depth > 0 && text.startsWith('}}', i)) {
      depth--
      i += 2
    } else {
      separator.lastIndex = i
      const match = depth === 0 ? separator.exec(text) : null
      if (match) {
        out += mask(text.slice(start, i)) + match[0]
        i = start = i + match[0].length
      } else {
        i++
      }
    }
  }
  return out + mask(text.slice(start))
}

function findClose(text: string, open: number): number {
  let depth = 0
  for (let i = open; i < text.length - 1; i++) {
    if (text.startsWith('{{', i)) {
      depth++
      i++
    } else if (text.startsWith('}}', i)) {
      if (--depth === 0) return i
      i++
    }
  }
  return -1
}

function longBracketAt(code: string, i: number) {
  const pattern = /\[(=*)\[/y
  pattern.lastIndex = i
  const match = pattern.exec(code)
  return match ? { bodyStart: i + match[0].length, close: `]${match[1]}]` } : null
}

// Only restore model-written text for local proposals.
export function restoreFor(session: MaskSession | null) {
  return (text: string) => {
    if (!session) return text
    const result = unmask(session, text)
    if (result.unknown.length) throw new ToolError('Use only placeholders you have read')
    return result.text
  }
}
