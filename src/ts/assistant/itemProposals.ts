import { groupRegexScripts, regexScriptGroupType, splitRegexScriptTypes } from '../process/regexScriptGroups'
import type { customscript, Message, RisuPersona } from '../storage/database.svelte'
import { contents, createProposal, itemObject, newItem } from './creation'
import { bind, hashOf, pending, proposeBookmark, type ChangeEnv, type ProposalEnv } from './proposals'
import { isBusy } from './room'
import { findText, placeText, type TextPlace } from './textPlace'
import { ToolError } from './toolError'
import type { Context, Revert, Scalar } from './types'

// The only lists whose items may be added or removed; module items stay edit-only.
const listsOf = ({ db, card, chat }: Context) => ({
  lorebook: card.globalLore as unknown[],
  local_lorebook: chat?.localLore as unknown[] | undefined,
  regex: card.customscript as unknown[],
  trigger: card.triggerscript as unknown[],
  greeting: card.alternateGreetings as unknown[],
  persona: db.personas as unknown[],
  asset: card.additionalAssets as unknown[],
})
type ListKind = keyof ReturnType<typeof listsOf>
type AddKind = Exclude<ListKind, 'asset'>
type ListItem =
  | { kind: AddKind; item: unknown; index: number; place?: TextPlace }
  | { kind: 'asset'; item: [string, string, string]; index: number; snapshot: string; place?: undefined }
export type Item = ListItem | { kind: 'variable'; item: Scalar; name: string } | { kind: 'message'; snapshot: string }

// Where an item was, and its contents then.
type Position = { index: number; hash: string; place?: TextPlace }

// The stored item itself. After a reload, or once its list was replaced, only its contents tell it apart.
type Live = { list: unknown[]; item: unknown }

// A stored record. An item has one, except for a regex script with several types, which has one per type.
type Stored = { index: number; record: unknown }

// The list with each regex script's types on its first record, so positions stay the same.
function itemsOf(kind: ListKind, list: unknown[]) {
  if (kind !== 'regex') return list
  const items = [...(list as customscript[])]
  for (const group of groupRegexScripts(items)) {
    items[group.indexes[0]] = { ...group.scripts[0], type: regexScriptGroupType(group) }
  }
  return items
}

// Tells identical items apart by their order.
function labelsOf(list: unknown[]) {
  const seen = new Map<string, number>()
  return list.map(item => {
    const hash = hashOf(item)
    seen.set(hash, (seen.get(hash) ?? 0) + 1)
    return hash + '#' + seen.get(hash)
  })
}

// Where a removed item goes back: beside the nearest neighbour it had when its removal was proposed, since several
// removals may be undone in any order. Items edited since are not found, so as many unknown ones are stepped over.
function returnIndex(list: string[], order: string[], index: number, fallback: number) {
  const edited = (from: number, step: 1 | -1, most: number) => {
    let count = 0
    for (let at = from; count < most && at >= 0 && at < list.length && !order.includes(list[at]); at += step) count++
    return count
  }
  for (let i = index - 1; i >= 0; i--) {
    const at = list.indexOf(order[i])
    if (at >= 0) return at + 1 + edited(at + 1, 1, index - i - 1)
  }
  for (let i = index + 1; i < order.length; i++) {
    const at = list.indexOf(order[i])
    if (at >= 0) return at - edited(at - 1, -1, i - index - 1)
  }
  return Math.min(fallback, list.length)
}

// Conversations that branched share their proposals, so a persona may already have been added from another one.
function listFor(ctx: Context, kind: ListKind, adding?: unknown) {
  if (kind === 'persona' && ctx.db.personas.some(({ id }) => id === (adding as RisuPersona)?.id)) return null
  if (kind === 'local_lorebook' && isBusy(ctx.chat)) return null
  return listsOf(ctx)[kind] ?? null
}

// Keeps the distance between the records. The reactive list wraps inserted objects, so this returns the instance it
// actually stores.
function insert(env: ChangeEnv, ctx: Context, kind: ListKind, list: unknown[], stored: Stored[], at: number): Live {
  for (const { index, record } of stored) list.splice(at + index - stored[0].index, 0, record)
  if (kind === 'persona' && at <= ctx.db.selectedPersona) ctx.db.selectedPersona++
  if (kind === 'local_lorebook') env.dirty(ctx.card.chaId, ctx.chat.id)
  return { list, item: list[at] }
}

function findItem(kind: ListKind, list: unknown[], item: unknown, { index, hash, place }: Position, live?: Live) {
  if (place) return findText(list, item, place)
  if (live?.list === list) return list.indexOf(live.item)
  const matches = itemsOf(kind, list).flatMap((other, i) => (hashOf(other) === hash ? i : []))
  return matches.includes(index) ? index : matches.length === 1 ? matches[0] : -1
}

// Removing refuses once the item changed since it was reviewed or added, so no later edit is lost.
function extract(
  env: ChangeEnv,
  ctx: Context,
  { kind, item }: AddChange | RemoveChange,
  position: Position,
  live?: Live,
) {
  const list = listFor(ctx, kind)
  if (!list) return null
  const at = findItem(kind, list, item, position, live)
  if (at < 0 || hashOf(itemsOf(kind, list)[at]) !== position.hash) return null
  // The selected persona's text lives on the database copy, so it stays put.
  if (kind === 'persona' && at === ctx.db.selectedPersona) return null
  let indexes = [at]
  if (kind === 'regex') {
    const scripts = list as customscript[]
    const types = splitRegexScriptTypes(item as customscript).map(script => script.type)
    const group = groupRegexScripts(scripts).find(group => group.indexes.includes(at))
    indexes = group.indexes.filter(index => types.includes(scripts[index].type))
  }
  const removed = indexes.map((index): Stored => ({ index, record: list[index] }))
  for (const index of indexes.reverse()) list.splice(index, 1)
  if (kind === 'persona' && at < ctx.db.selectedPersona) ctx.db.selectedPersona--
  if (kind === 'local_lorebook') env.dirty(ctx.card.chaId, ctx.chat.id)
  return removed
}

function addVariable(env: ProposalEnv, raw: Record<string, unknown>, text: (value: unknown) => string) {
  const name = text(raw.name)
  const value = typeof raw.value === 'string' ? text(raw.value) : raw.value
  if (!name || name === '$') throw new ToolError('Variable name is empty')
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
    throw new ToolError('Variable value must be text, a number or a boolean')
  }
  const key = name.startsWith('$') ? name : '$' + name
  if (key in (env.context().chat?.scriptstate ?? {})) throw new ToolError('The variable exists; edit it instead')
  return variableChange(env, 'add', 'variable', key, value)
}

function variableChange(env: ProposalEnv, kind: 'add' | 'remove', target: string, name: string, value: Scalar) {
  const label = name + ' = ' + String(value)
  const shown = kind === 'remove' ? { before: label, after: '' } : { before: '', after: label }
  env.propose({ kind, target, ...shown, ...bindVariable(env, { type: 'variable', kind, name, value }) })
  return pending
}

type VariableChange = { type: 'variable'; kind: 'add' | 'remove'; name: string; value: Scalar }

export function bindVariable(env: ChangeEnv, change: VariableChange) {
  const { kind, name, value } = change
  const swap = (present: boolean) => {
    const ctx = env.context()
    if (isBusy(ctx.chat)) return false
    const variables = (ctx.chat.scriptstate ??= {})
    if (name in variables !== present || (present && variables[name] !== value)) return false
    if (present) delete variables[name]
    else variables[name] = value
    env.dirty(ctx.card.chaId, ctx.chat.id)
    return true
  }
  const remove = kind === 'remove'
  return bind(
    change,
    () => swap(remove),
    () => swap(!remove),
  )
}

export function proposeAdd(env: ProposalEnv, kind: string, value: string) {
  const { context, propose, restore } = env
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    throw new ToolError('Expected valid JSON in value')
  }
  const raw = itemObject(parsed)
  const text = (field: unknown) => {
    if (field === undefined || field === null) return ''
    if (typeof field !== 'string') throw new ToolError('Text fields must be strings')
    return restore(field)
  }
  // Codex reads these names unmasked, so hidden text must not be restored into one.
  if ((kind === 'persona' || kind === 'character') && text(raw.name) !== (raw.name ?? '')) {
    throw new ToolError('Write the name out; placeholders cannot be used in it')
  }
  if (kind === 'variable') return addVariable(env, raw, text)
  if (kind === 'bookmark') return proposeBookmark(env, raw.index, text(raw.name).trim())
  if (
    kind === 'chat' &&
    Array.isArray(raw.summaryIndexes) &&
    raw.summaryIndexes.length &&
    env.reviewed.summaries !== contents(context().chat?.hypaV3Data?.summaries)
  ) {
    throw new ToolError('Read memory_index first')
  }
  if (kind === 'character' || kind === 'module' || kind === 'chat') {
    propose({ kind: 'add', target: kind, before: '', ...createProposal(kind, raw, text, env) })
    return pending
  }
  const listKind = kind as AddKind
  const item = newItem(listKind, raw, text)
  if (listKind === 'trigger' && listsOf(context()).trigger?.length) {
    throw new ToolError('The card already has triggers; edit its Lua trigger instead')
  }
  propose({
    kind: 'add',
    target: kind,
    before: '',
    after: typeof item === 'string' ? item : JSON.stringify(item, null, 2),
    ...bindAdd(env, { type: 'add', kind: listKind, item }),
  })
  return pending
}

type AddChange = { type: 'add'; kind: AddKind; item: unknown; added?: Position }

export function bindAdd(env: ChangeEnv, change: AddChange) {
  const { kind, item } = change
  let live: Live | undefined
  return bind(
    change,
    () => {
      const ctx = env.context()
      if (kind === 'greeting') ctx.card.alternateGreetings ??= []
      const list = listFor(ctx, kind, item)
      if (!list || (kind === 'trigger' && list.length)) return false
      const index = list.length
      const records = kind === 'regex' ? splitRegexScriptTypes(item as customscript) : [item]
      const stored = records.map((record, index) => ({ index, record }))
      live = insert(env, ctx, kind, list, stored, index)
      const place = typeof item === 'string' ? placeText(list, index) : undefined
      change.added = { index, hash: hashOf(itemsOf(kind, list)[index]), place }
      return true
    },
    () => extract(env, env.context(), change, change.added, live) !== null,
  )
}

// Only what users can change, since the app fills in other fields on its own.
const hashMessage = ({ data, swipes, swipeId, role, disabled, isComment }: Message) =>
  hashOf([data, swipes, swipeId, role, disabled, isComment])

type MessageRemoval = { type: 'removeMessage'; messageId: string; hash: string; undoLost: true }

export function bindMessageRemoval({ context }: ChangeEnv, change: MessageRemoval) {
  let restore: Revert
  return bind(
    change,
    () => {
      const ctx = context()
      if (!ctx.history || isBusy(ctx.chat)) return false
      const index = ctx.chat.message.findIndex(message => message.chatId === change.messageId)
      if (index < 0 || hashMessage(ctx.chat.message[index]) !== change.hash) return false
      const putBack = ctx.history.remove(ctx.card, ctx.chat, index)
      restore = () => {
        const current = context()
        return !!current.history && current.chat === ctx.chat && !isBusy(current.chat) && putBack()
      }
      return true
    },
    () => restore(),
  )
}

type RemoveChange = {
  type: 'remove'
  kind: ListKind
  item: unknown
  from: Position
  // Labels of the whole list, which tell where the item goes back.
  order: string[]
  // What was removed, and where its path was among the assets left out of prompts.
  removed?: Stored[]
  excludedAt?: number
}

export function bindRemove(env: ChangeEnv, change: RemoveChange, live?: Live) {
  const { kind, item, from, order } = change
  const path = kind === 'asset' ? (item as string[])[1] : undefined
  return bind(
    change,
    () => {
      const ctx = env.context()
      const removed = extract(env, ctx, change, from, live)
      if (!removed) return false
      const { card } = ctx
      const excluded = path === undefined ? -1 : (card.prebuiltAssetExclude?.indexOf(path) ?? -1)
      const dropsPath = excluded >= 0 && !card.additionalAssets.some(asset => asset[1] === path)
      if (dropsPath) card.prebuiltAssetExclude.splice(excluded, 1)
      Object.assign(change, { removed, excludedAt: dropsPath ? excluded : undefined })
      return true
    },
    () => {
      const ctx = env.context()
      const { removed, excludedAt } = change
      const list = listFor(ctx, kind, removed[0].record)
      if (!list) return false
      const at = returnIndex(labelsOf(itemsOf(kind, list)), order, from.index, removed[0].index)
      live = insert(env, ctx, kind, list, removed, at)
      if (excludedAt !== undefined) {
        const paths = (ctx.card.prebuiltAssetExclude ??= [])
        if (!paths.includes(path)) paths.splice(excludedAt, 0, path)
      }
      return true
    },
  )
}

export function proposeRemove(env: ProposalEnv, target: string, record: Item) {
  const { context, propose } = env
  if (record.kind === 'variable') return variableChange(env, 'remove', target, record.name, record.item)
  if (record.kind === 'message') {
    const message = JSON.parse(record.snapshot) as Message
    const { chatId: messageId, data, swipes } = message
    const change: MessageRemoval = { type: 'removeMessage', messageId, hash: hashMessage(message), undoLost: true }
    const shown = { target, before: data, after: '', swipeCount: swipes?.length }
    propose({ kind: 'remove', ...shown, ...bindMessageRemoval(env, change) })
    return pending
  }
  const { kind, item, index, place } = record
  if (kind === 'persona' && index === context().db.selectedPersona) {
    throw new ToolError('The selected persona cannot be deleted')
  }
  const list: unknown[] = listsOf(context())[kind]
  const from = { index, hash: hashOf(item), place }
  const change: RemoveChange = { type: 'remove', kind, item, from, order: labelsOf(itemsOf(kind, list)) }
  const preview = record.kind === 'asset' ? record.item[0] : item
  propose({
    kind: 'remove',
    target,
    before: typeof preview === 'string' ? preview : JSON.stringify(preview, null, 2),
    after: '',
    ...bindRemove(env, change, { list, item: list[index] }),
  })
  return pending
}
