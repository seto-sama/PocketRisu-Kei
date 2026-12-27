import {
  structureTool,
  apiStructureTool,
  editTool,
  patchTool,
  addTool,
  removeTool,
  searchTool,
  auditTool,
} from '../../../shared/assistantTool.mjs'
import { manualSummaryStart } from '../process/memory/manualSummary'
import { auditCard } from './audit'
import { contents } from './creation'
import { proposeEdit, proposePatch } from './fieldProposals'
import { fields, HISTORY_PAGE, searchSections } from './fields'
import { proposeAdd, proposeRemove } from './itemProposals'
import type { ProposalEnv, Reviewed } from './proposals'
import { maskCbs, restoreFor, type MaskSession } from './structureMask'
import { ToolError } from './toolError'
import type { Context, Field, Proposal, Scalar } from './types'

const PAGE_SIZE = 12000
const MAX_SEARCH_MATCHES = 60
const MAX_SEARCH_MESSAGES = 200

export function searchQuery(args: unknown) {
  const query = (args as { query?: unknown })?.query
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

export function createInspector(
  session: MaskSession | null,
  context: () => Context,
  onRead: (section: string) => void,
  proposals: Proposal[],
  dirty: ProposalEnv['dirty'],
  question = '',
) {
  const reviewed: Reviewed = { fields: new Map(), items: new Map(), messageIds: new Map() }
  const env: ProposalEnv = {
    session,
    context,
    dirty,
    reviewed,
    restore: restoreFor(session),
    propose(change) {
      proposals.push({ ...change, status: 'pending' })
      return proposals.at(-1)
    },
    messageEdits: new Map(),
  }
  // Codex searches the masked text it would read, so a pattern cannot probe what masking hides.
  // Plain text only: a model-written regex could backtrack for minutes on a long field.
  function search(query: string) {
    const lower = query.toLowerCase()
    const matches: { key: string; line: number; text: string }[] = []
    const ctx = context()
    const visit = (section: string, offset: number) => {
      let entries: Map<string, Field>
      try {
        entries = fields(ctx, section, offset).entries
      } catch {
        return
      }
      for (const [key, field] of entries) {
        const shown = display(session, field)
        if (typeof shown !== 'string') continue
        let hit = false
        shown.split('\n').forEach((line, index) => {
          if (matches.length >= MAX_SEARCH_MATCHES) return
          if (!line.toLowerCase().includes(lower)) return
          matches.push({ key, line: index + 1, text: line.slice(0, 300) })
          hit = true
        })
        // A found field can be patched without reading its whole section first.
        if (hit) reviewed.fields.set(key, { field, offset, shown })
      }
    }
    onRead('search')
    for (const section of searchSections) visit(section, 0)
    visit('presets', 0)
    visit('assets', 0)
    visit('bookmarks', 0)
    if (!session && ctx.history) visit('memory', 0)
    const messages = !session && ctx.history && ctx.chat ? ctx.chat.message.length : 0
    for (let offset = 0; offset < Math.min(messages, MAX_SEARCH_MESSAGES); offset += HISTORY_PAGE) {
      visit('history', offset)
    }
    return JSON.stringify({ matches, complete: matches.length < MAX_SEARCH_MATCHES && messages <= MAX_SEARCH_MESSAGES })
  }
  function read(section: string, offset: number) {
    const tool = session ? structureTool : apiStructureTool
    if (!tool.parameters.properties.section.enum.includes(section) || !Number.isSafeInteger(offset) || offset < 0) {
      throw new ToolError('Invalid structure request')
    }
    const ctx = context()
    const { entries, info, nextMessage } = fields(ctx, section, offset, reviewed.items)
    if (section === 'memory_index' || section === 'memory') {
      reviewed.summaries = contents(ctx.chat.hypaV3Data?.summaries)
    }
    if (section === 'message_index' || section === 'history' || section === 'bookmarks') {
      for (const { index } of info) {
        if (typeof index === 'number') reviewed.messageIds.set(index, ctx.chat.message[index].chatId)
      }
    }
    const values: Record<string, Scalar> = {}
    for (const [key, field] of entries) {
      const shown = display(session, field)
      values[key] = shown
      reviewed.fields.set(key, { field, offset, shown })
    }
    onRead(section)
    const shownInfo = session ? maskInfo(session, info, question.toLowerCase()) : info
    const text = JSON.stringify({ info: shownInfo, values })
    if (section === 'history' || section === 'message_index') {
      const summaryFrom = ctx.db.hypaV3 ? Math.max(0, manualSummaryStart(ctx.chat)) : null
      return { section, offset, total: ctx.chat.message.length, summaryFrom, data: text, nextOffset: nextMessage }
    }
    return {
      section,
      offset,
      data: text.slice(offset, offset + PAGE_SIZE),
      nextOffset: offset + PAGE_SIZE < text.length ? offset + PAGE_SIZE : null,
    }
  }
  return (name: string, args: unknown) => {
    if (!args || typeof args !== 'object') throw new ToolError('Invalid tool arguments')
    const { section, offset = 0, target, value, kind, edits } = args as Record<string, unknown>
    if (name === structureTool.name && typeof section === 'string' && typeof offset === 'number') {
      return JSON.stringify(read(section, offset))
    }
    if (name === editTool.name && typeof target === 'string' && typeof value === 'string') {
      return proposeEdit(env, target, value)
    }
    if (name === patchTool.name && typeof target === 'string') return proposePatch(env, target, edits)
    if (name === searchTool.name) return search(searchQuery(args))
    if (name === auditTool.name) {
      onRead('audit')
      return auditCard(context(), session)
    }
    if (name === addTool.name && typeof kind === 'string' && typeof value === 'string') {
      return proposeAdd(env, kind, value)
    }
    if (name === removeTool.name && typeof target === 'string') return proposeRemove(env, target)
    throw new ToolError('Unknown Theseus tool')
  }
}
