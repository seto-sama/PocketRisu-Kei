import { getChatBoundPersona } from '../chatBindingState'
import type { Chat, Database, character } from '../storage/database.svelte'
import type { RisuModule } from './modules'

export function setModuleModelBinding(db: Database, moduleId: string, presetId: string) {
  const bindings = { ...db.moduleModelBindings }
  if (presetId) bindings[moduleId] = presetId
  else delete bindings[moduleId]
  db.moduleModelBindings = bindings
}

export function setModuleScope(card: character, chat: Chat, id: string, scope: 'chat' | 'card' | 'off') {
  for (const owner of [card, chat]) {
    const enabled = owner === card ? scope === 'card' : scope === 'chat'
    if (enabled && !owner.modules?.includes(id)) owner.modules = [...(owner.modules ?? []), id]
    if (!enabled && owner.modules?.includes(id)) owner.modules = owner.modules.filter(item => item !== id)
  }
}

/** Returns the changed character IDs, since autosave only watches the open character. */
export function clearCharacterModuleConnections(db: Pick<Database, 'characters'>, moduleId: string): string[] {
  const changed = new Set<string>()
  for (const char of db.characters) {
    for (const owner of [char, ...char.chats]) {
      if (!owner.modules?.includes(moduleId)) continue
      owner.modules = owner.modules.filter(id => id !== moduleId)
      changed.add(char.chaId)
    }
  }
  return [...changed]
}

export function setGlobalModuleEnabled(
  db: Pick<Database, 'enabledModules' | 'characters'>,
  moduleId: string,
  enabled: boolean,
): string[] {
  const ids = new Set(db.enabledModules)
  let changedCharacterIds: string[] = []
  if (enabled) {
    ids.add(moduleId)
    changedCharacterIds = clearCharacterModuleConnections(db, moduleId)
  } else {
    ids.delete(moduleId)
  }
  db.enabledModules = [...ids]
  return changedCharacterIds
}

export function getEnabledModules(db: Database, char: character | undefined, chat: Chat | undefined): RisuModule[] {
  const boundPersona = getChatBoundPersona(db, chat)
  const persona = boundPersona ?? db.personas?.[db.selectedPersona]
  const ids = new Set([
    ...(db.enabledModules ?? []),
    ...(persona?.id && db.personaEnabledModules?.[persona.id] ? db.personaEnabledModules[persona.id] : []),
    ...(char?.modules ?? []),
    ...(chat?.modules ?? []),
    ...(boundPersona?.embeddedModule ? [boundPersona.embeddedModule.id] : []),
    ...(db.moduleIntergration
      ?.split(',')
      .map(value => value.trim())
      .filter(Boolean) ?? []),
  ])
  const seen = new Set<string>()
  return (db.modules ?? []).filter(module => {
    if (!module || seen.has(module.id) || (!ids.has(module.id) && !(module.namespace && ids.has(module.namespace)))) {
      return false
    }
    seen.add(module.id)
    return true
  })
}
