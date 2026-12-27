import { fields } from './fields'
import { pending, proposeBookmark, type ProposalEnv } from './proposals'
import { isBusy } from './room'
import { placeholderPattern, unmask, type MaskSession } from './structureMask'
import { findText, placeText, type TextPlace } from './textPlace'
import { ToolError } from './toolError'
import type { Context, Field, MessageField, Scalar } from './types'

function parse(session: MaskSession | null, field: Field, shown: Scalar, value: string): Scalar {
  const before = field.value
  if (field.binding) {
    if (!value) return ''
    const choice = field.binding.find(item => item.prefix === value)
    if (!choice) throw new ToolError('Use a listed binding prefix or an empty string')
    return choice.id
  }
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

// Another approved change may have shifted the item to a different key.
function locateField(
  entries: Map<string, Field>,
  { owner, prop }: Field,
  key: string,
  place: TextPlace | undefined,
  text: Scalar,
) {
  if (place) return key.replace(/\d+$/, String(findText(owner as unknown[], text, place)))
  const matches = (entry: Field | undefined) => entry?.owner === owner && entry.prop === prop
  if (matches(entries.get(key))) return key
  const found = [...entries.keys()].filter(other => matches(entries.get(other)))
  return found.length === 1 ? found[0] : undefined
}

export function proposeEdit(env: ProposalEnv, target: string, value: string) {
  const { context, dirty, propose } = env
  const record = env.reviewed.fields.get(target)
  if (!record || value.length > 200000) throw new ToolError('Read the field first and use its exact key')
  const { field, offset, shown } = record
  if (field.bookmark && field.prop === 'name') {
    return proposeBookmark(env, field.bookmark.index, env.restore(value).trim(), field.bookmark.entry)
  }
  if (!field.set && !field.message) throw new ToolError('This field is read-only')
  const before = field.value
  const next = parse(env.session, field, shown, value)
  // Do not confirm a guessed value to a masked caller.
  if (next === before && !(env.session && field.mask === 'opaque')) return 'Unchanged'
  if (field.message) return proposeMessageEdit(env, field.message, target, String(before), String(next))
  if (field.assetPath !== undefined && !String(next).trim()) throw new ToolError('Asset name is empty')
  let { place } = field
  const resolve = (entries: Map<string, Field>, key: string | undefined, ctx: Context) => {
    const current = entries.get(key)
    if (current?.owner !== field.owner || current.assetPath !== field.assetPath) return null
    if (current.preset !== field.preset) return null
    if (current.local && isBusy(ctx.chat)) return null
    if (current.range?.[1] !== field.range?.[1]) return null
    if (current.choices && !current.choices.includes(String(next))) return null
    if (field.binding) {
      // Resolve the reviewed choices by stable ID even if the picker was reordered.
      for (const id of [before, next]) {
        if (current.binding.find(item => item.id === id)?.name !== field.binding.find(item => item.id === id)?.name) {
          return null
        }
      }
    }
    return current
  }
  // Either direction only applies while the field still holds the value it started from.
  const swap = (from: Scalar, to: Scalar) => {
    const ctx = context()
    const { entries } = fields(ctx, target.split('.')[0], offset)
    const key = locateField(entries, field, target, place, from)
    const current = resolve(entries, key, ctx)
    if (!current || current.value !== from) return null
    if (from === to) return current
    if (current.local) dirty(ctx.card.chaId, ctx.chat.id)
    current.set(to)
    if (place) place = placeText(field.owner as unknown[], Number(current.prop))
    return current
  }
  const label = (value: Scalar) => {
    if (!field.binding || !value) return String(value)
    const option = field.binding.find(item => item.id === value)
    return option ? option.name + ' (' + option.prefix + ')' : 'missing'
  }
  propose({
    kind: 'edit',
    target,
    before: label(before),
    after: label(next),
    apply() {
      const applied = swap(before, next)
      if (!applied) return null
      return () => {
        if (!swap(next, before)) return false
        applied.afterUndo?.(next)
        return true
      }
    },
  })
  return pending
}

function proposeMessageEdit(
  { context, messageEdits, propose }: ProposalEnv,
  field: MessageField,
  target: string,
  before: string,
  after: string,
) {
  const { item, data, swipeId, translationKey } = field
  const isTranslation = translationKey !== undefined
  if (isTranslation && !after.trim()) throw new ToolError('Translation cannot be empty')
  const matches = (ctx: Context, expected: string) =>
    ctx.history &&
    !isBusy(ctx.chat) &&
    ctx.chat.message.includes(item) &&
    !item.kind &&
    item.swipeId === swipeId &&
    item.data === expected
  const edit = { kind: 'edit' as const, target, before, after }
  const first = messageEdits.get(item)
  const paired = first && first.data === data && first.swipeId === swipeId && first.isTranslation !== isTranslation
  const proposal = paired ? first.proposal : propose(edit)
  if (paired) {
    messageEdits.delete(item)
    const translation = isTranslation ? edit : proposal
    proposal.translation = { before: translation.before, after: translation.after }
    if (isTranslation) return pending
    Object.assign(proposal, edit)
  } else {
    messageEdits.set(item, { data, swipeId, isTranslation, proposal })
  }
  if (isTranslation) {
    const write = async (expected: string, text: string) => {
      const ctx = context()
      if (!matches(ctx, data)) return false
      return ctx.history.translations.set(translationKey, expected, text)
    }
    proposal.apply = async () => ((await write(before, after)) ? () => write(after, before) : null)
  } else {
    const swap = (from: string, to: string) => {
      const ctx = context()
      if (!matches(ctx, from)) return false
      ctx.history.edit(ctx.card, ctx.chat, item, to)
      return true
    }
    proposal.apply = async () => {
      // Cache the new pair before the chat renders. Undo still resolves the old key.
      let unlink: (() => Promise<void>) | undefined
      if (proposal.translation) {
        const ctx = context()
        if (!matches(ctx, before)) return null
        unlink = await ctx.history.translations.link(ctx, item, after, proposal.translation.after)
      }
      if (swap(before, after)) {
        return async () => {
          if (!swap(after, before)) return false
          await unlink?.()
          return true
        }
      }
      await unlink?.()
      return null
    }
  }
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

export function proposePatch(env: ProposalEnv, target: string, edits: unknown) {
  const record = env.reviewed.fields.get(target)
  if (!record) throw new ToolError('Read the field first and use its exact key')
  if (typeof record.shown !== 'string') throw new ToolError('Only text fields can be patched')
  if (
    !Array.isArray(edits) ||
    !edits.every(edit => typeof edit?.find === 'string' && typeof edit?.replace === 'string')
  ) {
    throw new ToolError('edits must be a list of {find, replace}')
  }
  return proposeEdit(env, target, applyPatches(record.shown, edits))
}
