import { findCbsClose } from '../parser/cbsTags'
import { ToolError } from './toolError'

export const placeholderPattern = /⟦([TV]\d+)⟧/g
// Longer digit runs may be phone numbers, dates or codes rather than values the structure depends on.
const safeLiteral = /^(?:-?\d{1,6}(?:\.\d{1,6})?|true|false|null|nil)$/

export const wordSet = (list: string) => new Set(list.trim().split(/\s+/))

const blockNames = wordSet('if if_pure when each func pure pure_display puredisplay code escape')
const luaToken = /0[xX][\da-fA-F.]*(?:[pP][+-]?\d+)?|\d[\d.]*(?:[eE][+-]?\d+)?|[A-Za-z_]\w*|[\u0080-\uffff]+/g
const luaLanguageNames = wordSet(`
  and break do else elseif end false for function goto if in local nil not or repeat return then true until
  while self _G _VERSION _ENV assert collectgarbage dofile error getmetatable ipairs load loadfile next pairs
  pcall print rawequal rawget rawlen rawset require select setmetatable tonumber tostring type xpcall warn
  unpack coroutine create isyieldable resume running status wrap yield close string byte char dump find format
  gmatch gsub len lower match rep reverse sub upper pack packsize table concat insert move remove sort math
  abs acos asin atan ceil cos deg exp floor fmod huge log max maxinteger min mininteger modf pi rad random
  randomseed sin sqrt tan tointeger ult os clock date difftime getenv time utf8 charpattern codes codepoint
  offset
`)
// CBS matches names case-insensitively, ignoring spaces, underscores and hyphens.
export const cbsNameKey = (name: string) => name.toLocaleLowerCase().replace(/[\s_-]/g, '')

const blockKeywords = wordSet('as and or not is isnot keep legacy vis tis var toggle > < >= <= == !=')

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

  value(text: string): string {
    if (!text.trim() || safeLiteral.test(text)) return text
    return this.reference(text)
  }

  // Global toggles and Lua state store their keys with prefixes absent from shorthand references.
  reference(text: string) {
    const prefix = /^(?:toggle_|__)+(?=.)/.exec(text)?.[0] ?? ''
    return prefix + this.name(text.slice(prefix.length))
  }

  name(text: string): string {
    if (!text) return text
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

// Keep the comma positions used by keyword mentions, including empty slots.
export function maskLoreKeys(session: MaskSession, text: string) {
  return text.replace(/[^,]+/g, part => {
    const key = part.trim()
    return part.replace(key, session.name(key))
  })
}

export function maskDefaultVariables(session: MaskSession, text: string) {
  return text.replace(/[^\r\n]+/g, line => {
    const at = line.indexOf('=')
    return at < 0 ? session.name(line) : session.reference(line.slice(0, at)) + '=' + session.name(line.slice(at + 1))
  })
}

export function mapCbs(text: string, plain: (part: string) => string, tag: (raw: string) => string) {
  let out = ''
  let i = 0
  while (i < text.length) {
    const open = text.indexOf('{{', i)
    const close = open < 0 ? -1 : findCbsClose(text, open)
    if (close < 0) return out + plain(text.slice(i))
    out += plain(text.slice(i, open)) + tag(text.slice(open, close + 2))
    i = close + 2
  }
  return out
}

export function maskCbs(session: MaskSession, text: string, plain = maskProse): string {
  return mapCbs(
    text,
    part => plain(session, part),
    raw => '{{' + maskTag(session, raw.slice(2, -2), plain) + '}}',
  )
}

export function maskLua(session: MaskSession, code: string): string {
  const longBracket = /(?:--)?\[(=*)\[/y
  let out = ''
  let plain = 0
  let i = 0
  const emit = (bodyStart: number, bodyEnd: number, end = bodyEnd) => {
    out +=
      maskLuaCode(session, code.slice(plain, bodyStart)) +
      maskCbs(session, code.slice(bodyStart, bodyEnd)) +
      code.slice(bodyEnd, end)
    plain = i = end
  }
  while (i < code.length) {
    const c = code[i]
    longBracket.lastIndex = i
    const long = (c === '[' || c === '-') && longBracket.exec(code)
    if (long) {
      const close = ']' + long[1] + ']'
      const end = code.indexOf(close, longBracket.lastIndex)
      if (end < 0) emit(longBracket.lastIndex, code.length)
      else emit(longBracket.lastIndex, end, end + close.length)
    } else if (code.startsWith('--', i)) {
      const newline = code.indexOf('\n', i)
      emit(i + 2, newline < 0 ? code.length : newline)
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

function maskTag(session: MaskSession, inner: string, plain: typeof maskProse): string {
  const nested = (part: string) => maskCbs(session, part, plain)
  if (inner.startsWith('//')) return '//' + nested(inner.slice(2))
  if (inner === ':else' || inner === '/' || inner === 'data') return inner
  if (inner.startsWith('/')) return blockNames.has(inner.slice(1)) ? inner : '/' + session.value(inner.slice(1))
  if (inner.startsWith('? ')) {
    return '? ' + mapParts(inner.slice(2), /[\s+\-*/%^()<>=!&|]+/y, nested)
  }
  if (inner.startsWith('#')) {
    const head = /^#[\w-]*/.exec(inner)![0]
    const rest = inner.slice(head.length)
    const maskWord = (word: string, start: number) => {
      const key =
        head === '#when' &&
        (/::(?:toggle|var)::$/.test(rest.slice(0, start)) ||
          /^::[tv]is(?:not)?::/.test(rest.slice(start + word.length)))
      if (key && (safeLiteral.test(word) || blockKeywords.has(word))) return session.name(word)
      return blockKeywords.has(word) ? word : nested(word)
    }
    const shownHead = blockNames.has(head.slice(1)) ? head : '#' + session.value(head.slice(1))
    return shownHead + mapParts(rest, rest.startsWith('::') ? /::/y : /\s+/y, maskWord)
  }
  const colon = inner.indexOf(':')
  const name = colon < 0 ? inner : inner.slice(0, colon)
  const shown = session.allowsCbs(name) ? name : maskProse(session, name)
  if (colon < 0) return shown
  const separator = inner[colon + 1] === ':' ? '::' : ':'
  const body = inner.slice(colon + separator.length)
  const args = mapParts(body, separator === '::' ? /::/y : /:/y, (part, start) => {
    if (!start && safeLiteral.test(part) && referenceCommands.has(cbsNameKey(name))) return session.name(part)
    return nested(part)
  })
  return shown + separator + args
}

const referenceCommands = wordSet(`
  getvar setvar addvar setdefaultvar getglobalvar raw path img image video audio bgm bg emotion asset videoimg
`)

export function maskProse(session: MaskSession, text: string): string {
  return text
    .split(/(\n|<(?:user|char|bot)>)/i)
    .map((part, i) => (i % 2 ? part : part.replace(/\S(?:[\s\S]*\S)?/, core => session.value(core))))
    .join('')
}

// Splits on `separator` outside nested {{ }}, masks the parts and keeps the separators.
function mapParts(text: string, separator: RegExp, mask: (part: string, start: number) => string): string {
  let out = ''
  let start = 0
  for (let i = 0; i < text.length;) {
    if (text.startsWith('{{', i)) {
      const close = findCbsClose(text, i)
      if (close < 0) break
      i = close + 2
      continue
    }
    separator.lastIndex = i
    const match = separator.exec(text)
    if (match) {
      out += mask(text.slice(start, i), start) + match[0]
      i = start = separator.lastIndex
    } else i++
  }
  return out + mask(text.slice(start), start)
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
