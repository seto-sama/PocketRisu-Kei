import { untrack } from 'svelte'
import { getChatBoundPromptPreset } from '../chatBindingState'
import { uiState } from '../stores.svelte'
import { changeToPreset, getCurrentChat, getDatabase, type Chat, type Database } from './database.svelte'
import { promptPresetFieldPairs } from './promptPresets'

// Only toggles are edited in place, so only they are copied below.
const recent = new Map<string, Partial<Database>>()

function remember(id: string, state: Partial<Database>) {
  recent.delete(id)
  recent.set(id, state)
  if (recent.size > 20) recent.delete(recent.keys().next().value!)
}

export function startPromptPresetSync() {
  return $effect.root(() => {
    $effect(() => {
      if (uiState.chatDeselected) return
      const chat = getCurrentChat()
      if (!chat?.id || chat._placeholder) return
      const db = getDatabase()
      const bound = getChatBoundPromptPreset(db, chat)
      if (bound && bound.id !== db.activePromptPresetId) {
        if (uiState.settingsOpen) return
        // Opening the chat already restored its toggles.
        untrack(() => changeToPreset(bound.id, false))
      }
      remember(chat.id, {
        ...Object.fromEntries(promptPresetFieldPairs.map(([, key]) => [key, db[key]])),
        activePromptPresetId: db.activePromptPresetId,
        promptTemplate: db.promptTemplate,
        globalChatVariables: { ...db.globalChatVariables },
        hypaV3PresetId: db.hypaV3PresetId,
        hypaV3Presets: db.hypaV3Presets,
      })
    })
    return () => recent.clear()
  })
}

// A background chat keeps the prompt settings it was last open with.
export function getChatDatabase(chat?: Partial<Pick<Chat, 'id'>> | null): Database {
  const db = getDatabase()
  const id = chat?.id
  const state = id && recent.get(id)
  if (!state || getCurrentChat()?.id === id) return db
  remember(id, state)
  return new Proxy(db, {
    get: (target, key) => Reflect.get(Object.hasOwn(state, key) ? state : target, key),
  })
}
