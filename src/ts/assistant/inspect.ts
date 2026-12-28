import {
  listTool,
  apiListTool,
  readTool,
  editTool,
  patchTool,
  addTool,
  removeTool,
  searchTool,
  auditTool,
  importChatTool,
} from '../../../shared/assistantTool.mjs'
import { unsummarizedStart } from '../process/memory/hypav3Data'
import { auditCard } from './audit'
import { scopeOf } from './changes'
import { contents, importRoom } from './creation'
import { proposeEdit, proposePatch } from './fieldProposals'
import { fields, HISTORY_PAGE, searchSections } from './fields'
import { proposeAdd, proposeRemove, type Item } from './itemProposals'
import { findLines, type LineMatch } from './lineMatches'
import { newReviewed, type ProposalEnv } from './proposals'
import { searchRegex } from './regexSearch'
import { maskCbs, restoreFor, type MaskSession } from './structureMask'
import { ToolError } from './toolError'
import type { Context, Field, Proposal, Scalar, ToolArgs } from './types'

const PAGE_SIZE = 12000
const ITEMS_SIZE = 30000
const EXCERPT_SIZE = 80
const MATCH_SIZE = 300
const MAX_SEARCH_MATCHES = 60
const MAX_SEARCH_MESSAGES = 200

export function searchQuery({ query }: ToolArgs) {
  if (typeof query !== 'string' || !query || query.length > 200) {
    throw new ToolError('Give a query of up to 200 characters')
  }
  return query
}

function display(session: MaskSession | null, field: Field) {
  if (field.binding) {
    return field.value ? (field.binding.find(item => item.id === field.value)?.prefix ?? 'missing') : ''
  }
  if (!session || field.mask === 'visible') return field.value
  if (field.mask === 'opaque') return session.name(String(field.value))
  if (typeof field.value !== 'string' || field.choices?.includes(field.value)) return field.value
  if (field.assetPath !== undefined) return session.reference(field.value)
  // An unnamed bookmark's display label is a chat excerpt, even for numeric messages.
  if (field.bookmark && field.prop === 'name') return session.value(field.bookmark.entry.customName ?? '')
  if (field.bookmark) return session.value(field.value)
  return (field.mask ?? maskCbs)(session, field.value)
}

// Codex sees names as placeholders, apart from those it needs to pick bindings.
function maskInfo(session: MaskSession, info: Record<string, unknown>[], question: string) {
  return info.map(item => {
    const { name, prefix, toggleKey, options } = item
    if (typeof name !== 'string') return item
    if (typeof prefix === 'string' && /^(?:model|prompt|persona)\.\d+$/.test(prefix)) return item
    const at = name ? question.indexOf(name.toLowerCase()) : -1
    const reference = typeof prefix === 'string' && /^(?:chat\.var|assets)\./.test(prefix)
    return {
      ...item,
      name: reference ? session.reference(name) : session.name(name),
      toggleKey: typeof toggleKey === 'string' ? session.reference(toggleKey) : undefined,
      options: Array.isArray(options) ? options.map(option => session.name(option)) : undefined,
      mentionedAt: at >= 0 ? at : undefined,
    }
  })
}

const nameKey = /\.\d+\.(?:comment|name)$/

const isKeyList = (keys: unknown): keys is string[] =>
  Array.isArray(keys) && keys.every(key => typeof key === 'string' && key.length <= 200)

// Whether a key is, or lies under, the one a pattern describes. Few wildcards, so matching stays fast.
function keyMatcher(pattern: string) {
  const parts = pattern.split(/\*+/)
  if (parts.length > 4) throw new ToolError('Use up to three * in a key')
  const source = parts.map(part => part.replace(/[^\w]/g, '\\$&')).join('.*')
  const regex = new RegExp(`^${source}(?:\\.|$)`)
  return (key: string) => regex.test(key)
}

// Keeps the match in view on long lines.
function excerpt(line: string, at: number) {
  if (line.length <= MATCH_SIZE) return line
  const start = Math.max(0, at - 60)
  const end = start + MATCH_SIZE
  return (start ? '…' : '') + line.slice(start, end) + (end < line.length ? '…' : '')
}

type Group = { info?: Record<string, unknown>; entries: [string, Field][] }

// Keeps the fields of an item with its info row, so a page never separates them.
function groupEntries(info: Record<string, unknown>[], entries: Map<string, Field>) {
  const groups: Group[] = info.map(row => ({ info: row, entries: [] }))
  const byPrefix = new Map(info.map((row, i) => [row.prefix, groups[i]]))
  for (const entry of entries) {
    let prefix = entry[0]
    while (prefix && !byPrefix.has(prefix)) prefix = prefix.slice(0, Math.max(0, prefix.lastIndexOf('.')))
    if (prefix) byPrefix.get(prefix).entries.push(entry)
    else groups.push({ entries: [entry] })
  }
  return groups
}

export function createInspector(
  session: MaskSession | null,
  context: () => Context,
  onRead: (section: string) => void,
  proposals: Proposal[],
  dirty: ProposalEnv['dirty'],
  question = '',
  reviewed = newReviewed(),
) {
  const env: ProposalEnv = {
    session,
    context,
    dirty,
    reviewed,
    restore: restoreFor(session),
    propose(change) {
      const { card, chat } = context()
      const at = { characterId: card.chaId, roomId: chat?.id, scope: scopeOf(change.data()) }
      proposals.push({ ...change, at, status: 'pending' })
      return proposals.at(-1)
    },
    messageEdits: new Map(),
  }
  // Codex searches the masked text it would read, so a pattern cannot probe what masking hides.
  function searchLines(keys: unknown) {
    if (!isKeyList(keys)) throw new ToolError('Give a list of keys')
    const matchers = keys.map(keyMatcher)
    const wants = (section: string) =>
      !keys.length || keys.some(key => key.split('.')[0].includes('*') || key.split('.')[0] === section)
    const lines: { key: string; field: Field; line: number; text: string; shown: string; name: () => string }[] = []
    const ctx = context()
    const visit = (section: string, offset: number) => {
      if (!wants(section)) return
      let content: ReturnType<typeof fields>
      try {
        content = fields(ctx, section, offset)
      } catch {
        return
      }
      for (const [key, field] of content.entries) {
        if (matchers.length && !matchers.some(matches => matches(key))) continue
        const shown = display(session, field)
        if (typeof shown !== 'string') continue
        const name = () => itemName(content, key)?.name
        shown.split('\n').forEach((text, index) => lines.push({ key, field, line: index + 1, text, shown, name }))
      }
    }
    onRead('search')
    for (const section of searchSections) visit(section, 0)
    visit('presets', 0)
    visit('assets', 0)
    visit('bookmarks', 0)
    if (!session && ctx.history) visit('memory', 0)
    const messages = !session && ctx.history && ctx.chat && wants('history') ? ctx.chat.message.length : 0
    for (let offset = 0; offset < Math.min(messages, MAX_SEARCH_MESSAGES); offset += HISTORY_PAGE) {
      visit('history', offset)
    }
    return {
      texts: lines.map(({ text }) => text),
      report(found: LineMatch[]) {
        const matches = found.map(([index, at]) => {
          const { key, field, line, text: whole, shown, name } = lines[index]
          const text = excerpt(whole, at)
          if (text === shown) reviewed.fields.set(key, field)
          reviewNumber(ctx, key)
          return { key, name: name(), line, text }
        })
        const complete = matches.length < MAX_SEARCH_MATCHES && messages <= MAX_SEARCH_MESSAGES
        return JSON.stringify({ matches, complete })
      },
    }
  }

  function search(args: ToolArgs) {
    const query = searchQuery(args)
    const { texts, report } = searchLines(args.keys ?? [])
    const limit = MAX_SEARCH_MATCHES
    if (args.regex === true) return searchRegex({ source: query, lines: texts, limit }).then(report)
    const lower = query.toLowerCase()
    return report(findLines(texts, line => line.toLowerCase().indexOf(lower), limit))
  }

  const isReadable = (section: string) =>
    (session ? listTool : apiListTool).parameters.properties.section.enum.includes(section)

  function reviewNumber(ctx: Context, key: unknown) {
    const index = /^(?:history|bookmarks)\.(\d+)/.exec(String(key))?.[1]
    if (index) reviewed.messageIds.set(+index, ctx.chat.message[+index].chatId)
  }

  function read(section: string, offset: number) {
    if (!isReadable(section) || !Number.isSafeInteger(offset) || offset < 0) {
      throw new ToolError('Invalid structure request')
    }
    const ctx = context()
    const { entries, info, nextMessage } = fields(ctx, section, offset, reviewed.items)
    if (section === 'memory_index' || section === 'memory') {
      reviewed.summaries = contents(ctx.chat.hypaV3Data?.summaries)
    }
    if (section === 'rooms') reviewed.roomIds = ctx.card.chats.map(room => room.id)
    onRead(section)
    const groups = groupEntries(session ? maskInfo(session, info, question.toLowerCase()) : info, entries)
    const messages = section === 'history' || section === 'message_index'
    let shown = groups.map(group => showGroup(group))
    const length = JSON.stringify(shown).length
    if (!messages && length > PAGE_SIZE) shown = groups.map(group => showGroup(group, true))
    const from = messages ? 0 : offset
    let end = from
    for (let size = 0; end < shown.length; end++) {
      size += JSON.stringify(shown[end]).length
      if (!messages && size > PAGE_SIZE && end > from) break
    }
    const page = shown.slice(from, end)
    const cut = new Set(page.flatMap(group => group.cut))
    for (const [key, field] of groups.slice(from, end).flatMap(group => group.entries)) {
      if (!cut.has(key)) reviewed.fields.set(key, field)
    }
    const rows = {
      info: page.flatMap(group => group.info ?? []),
      values: Object.assign({}, ...page.map(group => group.values)),
    }
    for (const { prefix } of rows.info) reviewNumber(ctx, prefix)
    if (messages) {
      const summaryFrom = ctx.db.hypaV3 ? Math.max(0, unsummarizedStart(ctx.chat)) : null
      return { section, offset, total: ctx.chat.message.length, summaryFrom, ...rows, nextOffset: nextMessage }
    }
    return { section, offset, ...rows, nextOffset: end < shown.length ? end : null }
  }

  // The brief form only sizes long texts, with an excerpt when nothing else names the item.
  function showGroup({ info, entries }: Group, brief = false) {
    const values: Record<string, Scalar> = {}
    const cut: string[] = []
    const named = entries.some(([key, { value }]) => value && nameKey.test(key))
    for (const [key, field] of entries) {
      const shown = display(session, field)
      if (brief && (shown === '' || shown === false)) continue
      if (brief && typeof shown === 'string' && shown.length > EXCERPT_SIZE * 2) {
        cut.push(key)
        values[key] = `${named ? '' : shown.slice(0, EXCERPT_SIZE)}…(${shown.length})`
      } else values[key] = shown
    }
    // A bare prefix adds nothing to the keys of its values.
    const bare = info && Object.keys(info).every(key => key === 'prefix' || info[key] === undefined)
    return { info: bare && Object.keys(values).length ? undefined : info, values, cut }
  }

  // The name of the item a field belongs to, unless the key already opens the item or its name.
  function itemName({ entries, info }: ReturnType<typeof fields>, key: string) {
    if (nameKey.test(key)) return
    let prefix = key.slice(0, Math.max(0, key.lastIndexOf('.')))
    for (; /\.\d+$/.test(prefix); prefix = prefix.slice(0, prefix.lastIndexOf('.'))) {
      const field = entries.get(prefix + '.comment') ?? entries.get(prefix + '.name')
      if (field?.value) return { prefix, name: String(display(session, field)) }
      const row = info.find(row => row.prefix === prefix && row.name)
      if (row) return { prefix, name: String((session ? maskInfo(session, [row], '')[0] : row).name) }
    }
  }

  // The section behind a key, with the history page that starts at its message.
  function sectionOf(ctx: Context, key: string): [string, number] | null {
    const [section, index] = key.split('.')
    if (!isReadable(section)) return null
    if (section !== 'history') return [section, 0]
    const offset = (ctx.chat?.message.length ?? 0) - 1 - Number(index)
    return Number.isSafeInteger(offset) && offset >= 0 ? [section, offset] : null
  }

  function readItems(keys: unknown, offset: unknown) {
    if (!isKeyList(keys) || !keys.length || !Number.isSafeInteger(offset) || Number(offset) < 0) {
      throw new ToolError('Give a list of keys and an offset')
    }
    const from = Number(offset)
    const ctx = context()
    const sections = new Map<string, ReturnType<typeof fields> & { items: Map<string, Item> }>()
    const info = new Map<unknown, Record<string, unknown>>()
    const values: Record<string, Scalar> = {}
    const continueAt: Record<string, number> = {}
    const missing: string[] = []
    let room = ITEMS_SIZE
    for (const key of new Set(keys)) {
      const at = sectionOf(ctx, key)
      if (!at) {
        missing.push(key)
        continue
      }
      const id = at.join(':')
      if (!sections.has(id)) {
        const items = new Map<string, Item>()
        sections.set(id, { ...fields(ctx, ...at, items), items })
      }
      const section = sections.get(id)
      const within = keyMatcher(key)
      const rows = section.info.filter(({ prefix }) => typeof prefix === 'string' && within(prefix))
      const entries = [...section.entries].filter(([name]) => within(name))
      if (!rows.length && !entries.length) {
        missing.push(key)
        continue
      }
      onRead(key)
      for (const row of session ? maskInfo(session, rows, question.toLowerCase()) : rows) info.set(row.prefix, row)
      for (const [name] of entries) {
        reviewNumber(ctx, name)
        const item = itemName(section, name)
        const isNamed =
          item &&
          (info.has(item.prefix) || entries.some(([key]) => nameKey.test(key) && key.startsWith(item.prefix + '.')))
        if (item && !isNamed) info.set(item.prefix, item)
      }
      for (const [name, item] of section.items) if (within(name)) reviewed.items.set(name, item)
      for (const [name, field] of entries) {
        if (name in values) continue
        const shown = display(session, field)
        if (typeof shown !== 'string') {
          values[name] = shown
          reviewed.fields.set(name, field)
          continue
        }
        values[name] = shown.slice(from, from + room)
        if (from + room < shown.length) continueAt[name] = from + room
        else reviewed.fields.set(name, field)
        room -= String(values[name]).length
      }
    }
    return {
      info: info.size ? [...info.values()] : undefined,
      values,
      continueAt: Object.keys(continueAt).length ? continueAt : undefined,
      missing: missing.length ? missing : undefined,
    }
  }

  function liveField(target: string) {
    const ctx = context()
    const at = sectionOf(ctx, target)
    const field = at && fields(ctx, ...at).entries.get(target)
    if (!field) throw new ToolError('No such field. Use an exact key')
    if (!field.set && !field.message && !(field.bookmark && field.prop === 'name')) {
      throw new ToolError('This field is read-only')
    }
    return { field, shown: display(session, field) }
  }

  function liveItem(target: string) {
    const ctx = context()
    const at = sectionOf(ctx, target)
    const items = new Map<string, Item>()
    if (at) fields(ctx, ...at, items)
    const item = items.get(target)
    if (!item) throw new ToolError('Use a listed card, room or persona item prefix')
    return item
  }

  // Keys are positions, so a replacement or removal must target what the model last saw under its key.
  function unseen(target: string) {
    const item = /^(.*\.\d+)\.[^.]+$/.exec(target)?.[1] ?? target
    const current = JSON.stringify(readItems([item], 0))
    return new ToolError(
      'Not proposed: you have not read the current content. Repeat the call if it still fits. ' + current,
    )
  }

  function edit(target: string, value: string) {
    const live = liveField(target)
    const seen = reviewed.fields.get(target)
    const { owner, prop, value: current } = live.field
    if (seen?.owner !== owner || seen.prop !== prop || seen.value !== current) {
      throw unseen(target)
    }
    return proposeEdit(env, target, live, value)
  }

  function remove(target: string) {
    const item = liveItem(target)
    const seen = reviewed.items.get(target)
    if (!seen || contents(seen) !== contents(item)) throw unseen(target)
    return proposeRemove(env, target, item)
  }

  return (name: string, args: ToolArgs): string | Promise<string> => {
    const { section, offset = 0, keys, target, value, kind, edits } = args
    if (name === listTool.name && typeof section === 'string' && typeof offset === 'number') {
      return JSON.stringify(read(section, offset))
    }
    if (name === readTool.name) return JSON.stringify(readItems(keys, offset))
    if (name === editTool.name && typeof target === 'string' && typeof value === 'string') {
      return edit(target, value)
    }
    // The text to find already proves the model knows what it changes.
    if (name === patchTool.name && typeof target === 'string') {
      return proposePatch(env, target, liveField(target), edits)
    }
    if (name === searchTool.name) return search(args)
    if (name === auditTool.name) {
      onRead('audit')
      return auditCard(context(), session)
    }
    if (name === addTool.name && typeof kind === 'string' && typeof value === 'string') {
      return proposeAdd(env, kind, value)
    }
    if (name === removeTool.name && typeof target === 'string') return remove(target)
    if (name === importChatTool.name) return importRoom(env, args)
    throw new ToolError('Unknown Theseus tool')
  }
}
