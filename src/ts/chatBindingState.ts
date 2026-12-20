import { emptyModelBinding } from './preset/types.ts'
import type { Chat, Database } from './storage/database.svelte.ts'

export function getEffectiveModelBinding(
  db: Pick<Database, 'showModelInSidebar' | 'defaultModelBinding'>,
  chat: Pick<Chat, 'modelBinding'> | null | undefined,
) {
  return db.showModelInSidebar === false ? db.defaultModelBinding : (chat?.modelBinding ?? db.defaultModelBinding)
}

// Only materialize a binding for a picker or an approved edit. Room defaults must not alias the global aux slots.
export function ensureModelBinding(db: Pick<Database, 'defaultModelBinding'>, chat?: Pick<Chat, 'modelBinding'>) {
  const defaults = db.defaultModelBinding
  if (chat && !chat.modelBinding) {
    chat.modelBinding = defaults ? { ...defaults, aux: { ...defaults.aux } } : emptyModelBinding()
  }
  const binding = chat ? chat.modelBinding : (db.defaultModelBinding ??= emptyModelBinding())
  binding.main ??= ''
  binding.sub ??= ''
  binding.separateAux ??= false
  binding.aux ??= {}
  binding.aux.memory ??= ''
  binding.aux.translate ??= ''
  binding.aux.otherAx ??= ''
  return binding
}

// Missing flags retain the enabled defaults used by older databases.
export function getChatBoundPersona(
  db: Pick<Database, 'personas'> & Partial<Pick<Database, 'showPersonaInSidebar'>>,
  chat: Pick<Chat, 'bindedPersona'> | undefined,
) {
  if (db.showPersonaInSidebar === false || !chat?.bindedPersona) return null
  return db.personas?.find(persona => persona.id === chat.bindedPersona) ?? null
}

export function getChatBoundPromptPreset(
  db: Pick<Database, 'showPresetInSidebar' | 'botPresets'>,
  chat: Pick<Chat, 'bindedBotPreset'> | undefined,
): Database['botPresets'][number] | null {
  if (db.showPresetInSidebar === false || !chat?.bindedBotPreset) return null
  return db.botPresets.find(preset => preset.id === chat.bindedBotPreset) ?? null
}
