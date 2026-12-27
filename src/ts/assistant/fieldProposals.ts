import { fields } from './fields'
import { bind, hashOf, pending, proposeBookmark, type ChangeEnv, type ProposalEnv } from './proposals'
import { isBusy } from './room'
import { placeholderPattern, unmask, type MaskSession } from './structureMask'
import { findText, placeText, type TextPlace } from './textPlace'
import { ToolError } from './toolError'
import type { Field, LinkedTranslation, MessageField, Scalar } from './types'

function parse(session: MaskSession | null, field: Field, shown: Scalar, value: string): Scalar {
  const before = field.value
  if (field.binding) {
    if (!value) return ''
    const choice = field.binding.find(item => item.prefix === value)
    if (!choice) throw new ToolError('Use a listed binding prefix or an empty string')
    return choice.id
  }
  if (field.parse) return field.parse(value)
  if (typeof before === 'string') {
    if (field.choices && !field.choices.includes(value)) throw new ToolError('Use one of the listed choices')
    if (!session) return value
    const result = unmask(session, value)
    if (result.unknown.length || [...value.matchAll(placeholderPattern)].some(m => !String(shown).includes(m[0]))) {
      throw new ToolError('Use only placeholders from this field')
    }
    return result.text
  }
  if (typeof before === 'boolean') {
    if (value !== 'true' && value !== 'false') throw new ToolError('Expected true or false')
    return value === 'true'
  }
  const next = Number(value)
  if (next === field.disabledValue) return next
  if (
    !value.trim() ||
    !(field.decimal ? Number.isFinite(next) : Number.isSafeInteger(next)) ||
    (field.range && (next < field.range[0] || next > field.range[1]))
  ) {
    throw new ToolError('Invalid number')
  }
  return next
}

type FieldChange = {
  type: 'field'
  key: string
  prop: string
  from: Scalar
  to: Scalar
  owner: string
  local?: boolean
  place?: TextPlace
  preset?: string
  assetPath?: string
  max?: number
  // Names of the bound items by ID, as reviewed.
  names?: Record<string, string>
  // The undo needs state that is not saved.
  undoLost?: boolean
}

// Items of these lists may have no ID, so they are known by their contents. Any other owner is the only one for its key.
const listed = /^(?:lorebook|cbs|lua|memory|prompt|assets)\.(?:\w+\.)*\d/
function ownerId(key: string, owner: object) {
  const { chaId, id = chaId } = owner as { chaId?: unknown; id?: unknown }
  if (typeof id === 'string') return id
  return listed.test(key) ? hashOf(owner) : ''
}

const maxOf = ({ range }: Field) => (Number.isFinite(range?.[1]) ? range[1] : undefined)
const shapeOf = (key: string) => key.replace(/\d+/g, '#')

export function bindField({ context, dirty }: ChangeEnv, change: FieldChange, owner?: object) {
  const { key, prop, from, to, preset, assetPath, max, names } = change
  // The room the owner was found in, if it belongs to one.
  let room = owner && context().chat
  let afterUndo: Field['afterUndo']

  // The owner is held from here on, so other changes to it or its list no longer matter.
  function locate() {
    const ctx = context()
    if (owner && (!change.local || ctx.chat === room)) return
    // The room was unloaded and loaded again.
    if (owner) change.owner = ownerId(key, owner)
    owner = undefined
    room = ctx.chat
    const { entries } = fields(ctx, key.split('.')[0], 0)
    const matches = (name: string) => {
      const field = entries.get(name)
      if (!field || field.preset !== preset || (!change.place && field.prop !== prop)) return false
      return ownerId(name, field.owner) === change.owner
    }
    const names = matches(key)
      ? [key]
      : [...entries.keys()].filter(name => shapeOf(name) === shapeOf(key) && matches(name))
    const owners = new Set(names.map(name => entries.get(name).owner))
    if (owners.size === 1) [owner] = owners
  }

  // Another approved change may have shifted the item to a different key.
  function find(entries: Map<string, Field>, text: Scalar) {
    const { place } = change
    if (place) return entries.get(key.replace(/\d+$/, String(findText(owner as unknown[], text, place))))
    const matches = (field: Field | undefined) => field?.owner === owner && field.prop === prop
    if (matches(entries.get(key))) return entries.get(key)
    const found = [...entries.values()].filter(matches)
    return found.length === 1 ? found[0] : undefined
  }

  // Either direction only applies while the field still holds the value it started from.
  function swap(from: Scalar, to: Scalar) {
    locate()
    if (!owner) return null
    const ctx = context()
    const current = find(fields(ctx, key.split('.')[0], 0).entries, from)
    if (current?.owner !== owner || current.value !== from) return null
    if (current.assetPath !== assetPath || current.preset !== preset || maxOf(current) !== max) return null
    if (current.local && isBusy(ctx.chat)) return null
    if (current.choices && !current.choices.includes(String(change.to))) return null
    // The reviewed choices are resolved by stable ID even if the picker was reordered.
    if (names && [from, to].some(id => current.binding?.find(item => item.id === id)?.name !== names[String(id)])) {
      return null
    }
    if (from === to) return current
    if (current.local) dirty(ctx.card.chaId, ctx.chat.id)
    current.set(to)
    if (change.place) change.place = placeText(owner as unknown[], Number(current.prop))
    return current
  }

  return bind(
    change,
    () => {
      const applied = swap(from, to)
      if (!applied) return false
      afterUndo = applied.afterUndo
      change.undoLost = !!afterUndo
      return true
    },
    () => {
      if (!swap(to, from)) return false
      afterUndo?.(to)
      return true
    },
    locate,
    () => {
      if (owner) change.owner = ownerId(key, owner)
      return change
    },
  )
}

// A field as it is now, with the text the model sees for it.
type LiveField = { field: Field; shown: Scalar }

export function proposeEdit(env: ProposalEnv, target: string, { field, shown }: LiveField, value: string) {
  if (value.length > 200000) throw new ToolError('The value is too long')
  if (field.bookmark && field.prop === 'name') {
    return proposeBookmark(env, field.bookmark.index, env.restore(value).trim(), field.bookmark.entry)
  }
  const before = field.value
  const next = parse(env.session, field, shown, value)
  // Do not confirm a guessed value to a masked caller.
  if (next === before && !(env.session && field.mask === 'opaque')) return 'Unchanged'
  if (field.message) return proposeMessageEdit(env, field.message, target, String(before), String(next))
  if (field.assetPath !== undefined && !String(next).trim()) throw new ToolError('Asset name is empty')
  const choice = (id: Scalar) => field.binding?.find(item => item.id === id)
  const label = (value: Scalar) => {
    if (!field.binding || !value) return String(value)
    const option = choice(value)
    return option ? option.name + ' (' + option.prefix + ')' : 'missing'
  }
  const { owner, prop, local, place, preset, assetPath } = field
  const change: FieldChange = {
    type: 'field',
    key: target,
    prop,
    from: before,
    to: next,
    owner: ownerId(target, owner),
    local,
    place,
    preset,
    assetPath,
    max: maxOf(field),
    names: field.binding && Object.fromEntries([before, next].map(id => [String(id), choice(id)?.name])),
  }
  env.propose({ kind: 'edit', target, before: label(before), after: label(next), ...bindField(env, change, owner) })
  return pending
}

export type MessageChange = {
  type: 'message'
  messageId: string
  swipeId?: number
  // The message text, and what it becomes unless only its translation changes.
  from: string
  to?: string
  translation?: { key: string; from: string; to: string }
  // What caching the translation of the new text replaced.
  linked?: LinkedTranslation
}

export function bindMessage({ context }: ChangeEnv, change: MessageChange) {
  const { messageId, swipeId, from } = change
  function find(expected: string) {
    const ctx = context()
    if (!ctx.history || isBusy(ctx.chat)) return null
    const item = ctx.chat.message.find(message => message.chatId === messageId)
    return item && !item.kind && item.swipeId === swipeId && item.data === expected ? { ctx, item } : null
  }
  function swap(expected: string, text: string) {
    const found = find(expected)
    if (!found) return false
    const { ctx, item } = found
    ctx.history.edit(ctx.card, ctx.chat, item, text)
    return true
  }
  async function translate(expected: string, text: string) {
    const found = find(from)
    return !!found && found.ctx.history.translations.set(change.translation.key, expected, text)
  }
  async function unlink() {
    const { linked, translation } = change
    change.linked = undefined
    if (linked) await context().history?.translations.unlink(linked, translation.to)
  }
  return bind(
    change,
    async () => {
      const { to, translation } = change
      if (to === undefined) return translate(translation.from, translation.to)
      if (translation) {
        // Cache the new pair before the chat renders. Undo still resolves the old key.
        const found = find(from)
        if (!found) return false
        change.linked = await found.ctx.history.translations.link(found.ctx, found.item, to, translation.to)
      }
      if (swap(from, to)) return true
      await unlink()
      return false
    },
    async () => {
      const { to, translation } = change
      if (to === undefined) return translate(translation.to, translation.from)
      if (!swap(to, from)) return false
      await unlink()
      return true
    },
  )
}

function proposeMessageEdit(env: ProposalEnv, field: MessageField, target: string, before: string, after: string) {
  const { item, data, swipeId, translationKey } = field
  const isTranslation = translationKey !== undefined
  if (isTranslation && !after.trim()) throw new ToolError('Translation cannot be empty')
  const part = isTranslation ? { translation: { key: translationKey, from: before, to: after } } : { to: after }
  const shown = { kind: 'edit' as const, target, before, after }
  const first = env.messageEdits.get(item)
  if (first?.change.from === data && first.change.swipeId === swipeId && !(Object.keys(part)[0] in first.change)) {
    const { change, proposal } = first
    Object.assign(change, part)
    if (!isTranslation) Object.assign(proposal, shown)
    proposal.translation = { before: change.translation.from, after: change.translation.to }
    return pending
  }
  const change: MessageChange = { type: 'message', messageId: item.chatId, swipeId, from: data, ...part }
  env.messageEdits.set(item, { change, proposal: env.propose({ ...shown, ...bindMessage(env, change) }) })
  return pending
}

// Each find must match exactly once, so an edit never lands on the wrong occurrence.
function applyPatches(text: string, edits: { find: string; replace: string }[]) {
  if (!edits.length) throw new ToolError('No edits given')
  for (const [n, { find, replace }] of edits.entries()) {
    if (!find) throw new ToolError(`Edit ${n + 1}: find is empty`)
    const at = text.indexOf(find)
    if (at < 0) throw new ToolError(`Edit ${n + 1}: find text not found; copy it exactly from the field`)
    if (text.indexOf(find, at + 1) >= 0) {
      throw new ToolError(`Edit ${n + 1}: find text is not unique; include more context`)
    }
    text = text.slice(0, at) + replace + text.slice(at + find.length)
  }
  return text
}

export function proposePatch(env: ProposalEnv, target: string, live: LiveField, edits: unknown) {
  if (typeof live.shown !== 'string') throw new ToolError('Only text fields can be patched')
  if (
    !Array.isArray(edits) ||
    !edits.every(edit => typeof edit?.find === 'string' && typeof edit?.replace === 'string')
  ) {
    throw new ToolError('edits must be a list of {find, replace}')
  }
  return proposeEdit(env, target, live, applyPatches(live.shown, edits))
}
