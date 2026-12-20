import { addTool } from '../../../shared/assistantTool.mjs'
import type { Message } from '../storage/database.svelte'
import { contents, createProposal, itemObject, newItem } from './creation'
import { pending, proposeBookmark, type ProposalEnv } from './proposals'
import { isBusy } from './room'
import { findText, placeText, type TextPlace } from './textPlace'
import { ToolError } from './toolError'
import type { Context, Scalar } from './types'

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
type ItemKind = Item['kind']
const roomKinds: ItemKind[] = ['local_lorebook', 'variable']

// Where a removed item goes back: beside the nearest neighbour it had when its removal was proposed, since several
// removals may be undone in any order. Texts edited since are not found, so as many unknown items are stepped over.
function returnIndex(list: unknown[], order: unknown[], index: number, fallback: number) {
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

function listFor(ctx: Context, kind: ListKind) {
  if (kind === 'local_lorebook' && isBusy(ctx.chat)) return null
  return listsOf(ctx)[kind] ?? null
}

function touched(env: ProposalEnv, ctx: Context, kind: ItemKind) {
  if (roomKinds.includes(kind)) env.dirty(ctx.card.chaId, ctx.chat.id)
}

function insert(env: ProposalEnv, ctx: Context, kind: ListKind, item: unknown, at: number) {
  const list = listFor(ctx, kind)
  if (!list) return false
  list.splice(at, 0, item)
  if (kind === 'persona' && at <= ctx.db.selectedPersona) ctx.db.selectedPersona++
  touched(env, ctx, kind)
  return true
}

// Removing refuses once the item changed since it was reviewed or added, so no later edit is lost.
function extract(env: ProposalEnv, ctx: Context, kind: ListKind, record: ListItem, snapshot: string) {
  const list = listFor(ctx, kind)
  if (!list) return -1
  const at = record.place ? findText(list, record.item, record.place) : list.indexOf(record.item)
  if (at < 0 || contents(list[at]) !== snapshot) return -1
  // The selected persona's text lives on the database copy, so it stays put.
  if (kind === 'persona' && at === ctx.db.selectedPersona) return -1
  list.splice(at, 1)
  if (kind === 'persona' && at < ctx.db.selectedPersona) ctx.db.selectedPersona--
  touched(env, ctx, kind)
  return at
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
  const swap = (present: boolean) => {
    const ctx = env.context()
    if (isBusy(ctx.chat)) return false
    const variables = (ctx.chat.scriptstate ??= {})
    if (name in variables !== present || (present && variables[name] !== value)) return false
    if (present) delete variables[name]
    else variables[name] = value
    touched(env, ctx, 'variable')
    return true
  }
  const remove = kind === 'remove'
  const label = name + ' = ' + String(value)
  env.propose({
    kind,
    target,
    before: remove ? label : '',
    after: remove ? '' : label,
    apply: () => (swap(remove) ? () => swap(!remove) : null),
  })
  return pending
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
    propose({ kind: 'add', target: kind, before: '', ...createProposal(kind, raw, text, context) })
    return pending
  }
  if (!addTool.parameters.properties.kind.enum.includes(kind)) throw new ToolError('Unknown kind')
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
    apply() {
      const ctx = context()
      if (listKind === 'local_lorebook' && ctx.chat && !ctx.chat.localLore) ctx.chat.localLore = []
      if (listKind === 'greeting' && !ctx.card.alternateGreetings) ctx.card.alternateGreetings = []
      const list = listFor(ctx, listKind)
      if (!list || (listKind === 'trigger' && list.length)) return null
      const at = list.length
      insert(env, ctx, listKind, item, at)
      // The reactive list wraps inserted objects, so track the instance it actually stores.
      const place = typeof item === 'string' ? placeText(list, at) : undefined
      const record = { kind: listKind, item: list[at], index: at, place }
      const snapshot = contents(record.item)
      return () => extract(env, context(), listKind, record, snapshot) >= 0
    },
  })
  return pending
}

function removeMessage({ context, propose }: ProposalEnv, target: string, snapshot: string) {
  const { chatId, data, swipes } = JSON.parse(snapshot) as Message
  propose({
    kind: 'remove',
    target,
    before: data,
    swipeCount: swipes?.length,
    after: '',
    apply() {
      const ctx = context()
      if (!ctx.history || isBusy(ctx.chat)) return null
      const index = ctx.chat.message.findIndex(message => message.chatId === chatId)
      if (index < 0 || JSON.stringify(ctx.chat.message[index]) !== snapshot) return null
      const restore = ctx.history.remove(ctx.card, ctx.chat, index)
      return () => {
        const current = context()
        return !!current.history && current.chat === ctx.chat && !isBusy(current.chat) && restore()
      }
    },
  })
  return pending
}

export function proposeRemove(env: ProposalEnv, target: string) {
  const { context, propose } = env
  const record = env.reviewed.items.get(target)
  if (!record) throw new ToolError('Read the section first and use a listed card, room or persona item prefix')
  if (record.kind === 'variable') return variableChange(env, 'remove', target, record.name, record.item)
  if (record.kind === 'message') return removeMessage(env, target, record.snapshot)
  const kind = record.kind
  if (kind === 'persona' && record.index === context().db.selectedPersona) {
    throw new ToolError('The selected persona cannot be deleted')
  }
  const snapshot = record.kind === 'asset' ? record.snapshot : contents(record.item)
  const order = [...listsOf(context())[kind]]
  const preview = record.kind === 'asset' ? record.item[0] : record.item
  propose({
    kind: 'remove',
    target,
    before: typeof preview === 'string' ? preview : JSON.stringify(preview, null, 2),
    after: '',
    apply() {
      const ctx = context()
      const at = extract(env, ctx, kind, record, snapshot)
      if (at < 0) return null
      const restoreItem = () => {
        const ctx = context()
        return insert(env, ctx, kind, record.item, returnIndex(listsOf(ctx)[kind] ?? [], order, record.index, at))
      }
      if (record.kind !== 'asset') return restoreItem
      const path = record.item[1]
      const excluded = ctx.card.prebuiltAssetExclude
      const index = excluded?.indexOf(path) ?? -1
      if (index < 0 || ctx.card.additionalAssets.some(asset => asset[1] === path)) return restoreItem
      excluded.splice(index, 1)
      return () => {
        if (!restoreItem()) return false
        const paths = (ctx.card.prebuiltAssetExclude ??= [])
        if (!paths.includes(path)) paths.splice(index, 0, path)
        return true
      }
    },
  })
  return pending
}
