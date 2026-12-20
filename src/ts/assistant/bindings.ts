import { valuesEqual } from '../../../shared/guardedDelta.mjs'
import { ensureModelBinding, getEffectiveModelBinding } from '../chatBindingState'
import type { Chat, Database } from '../storage/database.svelte'
import { getEnabledModules, setModuleModelBinding, setModuleScope } from '../process/moduleSelection'
import { isLoaded } from './room'
import type { Context, Field } from './types'

export type BindingChoice = { prefix: string; id: string; name: string }

export function listBindings(
  { db, card, chat, activatePrompt }: Context,
  entries: Map<string, Field>,
  info: Record<string, unknown>[],
) {
  function choices(kind: string, list: { id?: string; name?: string }[], selected?: string) {
    const result: BindingChoice[] = []
    list.forEach(({ id, name }, index) => {
      if (!id) return
      const prefix = kind + '.' + index
      if (kind === 'persona' && index === db.selectedPersona) name = db.username
      info.push({ prefix, name, selected: selected === id || undefined })
      result.push({ prefix, id, name: name ?? '' })
    })
    return result
  }
  const models = choices('model', db.modelPresets)
  function slot(owner: Database | Chat, prop: string, field: Pick<Field, 'value' | 'binding' | 'set' | 'afterUndo'>) {
    const local = owner === chat
    entries.set('bindings.' + (local ? 'chat.' : 'default.') + prop, { owner, local, prop, ...field })
  }
  function modelSlots(room?: Chat) {
    const owner = room ?? db
    const current = getEffectiveModelBinding(db, room)
    const write = () => ensureModelBinding(db, room)
    // Undo the first override without freezing the room to today's defaults.
    const afterUndo =
      room && !room.modelBinding
        ? () => {
            if (valuesEqual(room.modelBinding, ensureModelBinding(db, {}))) room.modelBinding = undefined
          }
        : undefined
    for (const key of ['main', 'sub'] as const) {
      slot(owner, key, {
        value: current?.[key] ?? '',
        binding: models,
        afterUndo,
        set: id => (write()[key] = String(id)),
      })
    }
    slot(owner, 'separateAux', {
      value: current?.separateAux ?? false,
      afterUndo,
      set: value => (write().separateAux = Boolean(value)),
    })
    for (const key of ['memory', 'translate', 'otherAx'] as const) {
      slot(owner, key, {
        value: current?.aux?.[key] ?? '',
        binding: models,
        afterUndo,
        set: id => (write().aux[key] = String(id)),
      })
    }
  }
  modelSlots()
  const enabled = new Set(getEnabledModules(db, card, chat))
  db.modules.forEach((module, i) => {
    if (module.mcp) return
    const { id, name } = module
    const prefix = 'bindings.module.' + i
    const global = db.enabledModules?.includes(id)
    info.push({ prefix, name, enabled: enabled.has(module), global })
    entries.set(prefix + '.model', {
      owner: module,
      prop: 'model',
      value: db.moduleModelBindings?.[id] ?? '',
      binding: models,
      set: value => setModuleModelBinding(db, id, String(value)),
    })
    if (!isLoaded(chat) || global) return
    entries.set(prefix + '.scope', {
      owner: module,
      prop: 'scope',
      local: true,
      choices: ['off', 'chat', 'card'],
      value: chat.modules?.includes(id) ? 'chat' : card.modules?.includes(id) ? 'card' : 'off',
      set: value => setModuleScope(card, chat, id, value as 'chat' | 'card' | 'off'),
    })
  })
  if (!isLoaded(chat)) return
  info.push({
    modelSource: db.showModelInSidebar === false ? 'global only' : chat.modelBinding ? 'chat' : 'inherited',
    promptParamsForced: !!db.modelPresetPromptParamsFirst,
  })
  if (db.showModelInSidebar !== false) modelSlots(chat)
  if (db.showPresetInSidebar !== false) {
    const active = db.activePromptPresetId
    slot(chat, 'prompt', {
      value: chat.bindedBotPreset ?? '',
      binding: choices('prompt', db.botPresets, active),
      afterUndo: applied => {
        if (!chat.bindedBotPreset && active && db.activePromptPresetId === applied) activatePrompt?.(active)
      },
      set: id => {
        chat.bindedBotPreset = String(id)
        if (id && db.activePromptPresetId !== id) activatePrompt?.(String(id))
      },
    })
    if (!db.modelPresetPromptParamsFirst) {
      slot(chat, 'usePromptPresetParams', {
        value: !!chat.usePromptPresetParams,
        set: value => (chat.usePromptPresetParams = Boolean(value)),
      })
    }
  }
  if (db.showPersonaInSidebar !== false) {
    slot(chat, 'persona', {
      value: chat.bindedPersona ?? '',
      binding: choices('persona', db.personas, db.personas[db.selectedPersona]?.id),
      set: id => (chat.bindedPersona = String(id)),
    })
  }
}
