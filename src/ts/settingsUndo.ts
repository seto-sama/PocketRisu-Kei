import { language } from 'src/lang'
import { DBState } from './stores.svelte'
import { requestImmediateSave } from './storage/databaseSave.svelte'
import { cloneChatValue } from './storage/chatWorkingCopy'
import { clearCharacterModuleConnections } from './process/moduleSelection'
import { removePresetItem } from './preset/collection'
import { removePluginMenuItems } from './sidebarMenuOrder'
import { recordPatchUndo, recordUndo } from './undo'
import { valuesEqual } from '../../shared/guardedDelta.mjs'
import { loadPlugins } from './plugins/plugins.svelte'

function moduleState() {
  const db = DBState.db
  return cloneChatValue({
    modules: db.modules,
    enabledModules: db.enabledModules,
    personaEnabledModules: db.personaEnabledModules,
    moduleModelBindings: db.moduleModelBindings,
    characters: db.characters.map(character => ({
      chaId: character.chaId,
      modules: character.modules,
      chats: character.chats.map(chat => ({ id: chat.id, modules: chat.modules })),
    })),
  })
}

export function deleteModuleWithUndo(id: string): void {
  const db = DBState.db
  const result = removePresetItem(db.modules, -1, id, 0)
  if (!result.changed) return
  const before = moduleState()
  const affectedCharacters = before.characters
    .filter(character => character.modules?.includes(id) || character.chats.some(chat => chat.modules?.includes(id)))
    .map(character => character.chaId)
  db.enabledModules = db.enabledModules.filter(moduleId => moduleId !== id)
  for (const [personaId, modules] of Object.entries(db.personaEnabledModules ?? {})) {
    db.personaEnabledModules[personaId] = modules.filter(moduleId => moduleId !== id)
    if (!db.personaEnabledModules[personaId].length) delete db.personaEnabledModules[personaId]
  }
  if (db.moduleModelBindings) delete db.moduleModelBindings[id]
  clearCharacterModuleConnections(db, id)
  db.modules = result.items
  recordPatchUndo({
    before,
    after: moduleState(),
    read: moduleState,
    write: async restored => {
      const db = DBState.db
      db.modules = restored.modules
      db.enabledModules = restored.enabledModules
      db.personaEnabledModules = restored.personaEnabledModules
      db.moduleModelBindings = restored.moduleModelBindings
      for (const state of restored.characters) {
        const character = db.characters.find(item => item.chaId === state.chaId)
        if (!character) continue
        character.modules = state.modules
        for (const chatState of state.chats) {
          const chat = character.chats.find(item => item.id === chatState.id)
          if (chat) chat.modules = chatState.modules
        }
      }
      await requestImmediateSave({ characterIds: affectedCharacters, requireSuccess: true })
    },
    message: language.moduleDeleted,
  })
  void requestImmediateSave({ characterIds: affectedCharacters })
}

export function deletePromptBlockWithUndo(index: number): boolean {
  const db = DBState.db
  if (!db.promptTemplate[index]) return false
  const presetId = db.activePromptPresetId
  function template() {
    const db = DBState.db
    const preset = db.botPresets.find(preset => preset.id === presetId)
    if (!preset) throw new Error(language.undoConflict)
    return db.activePromptPresetId === presetId ? db.promptTemplate : preset.promptTemplate
  }
  const previous = cloneChatValue(db.promptTemplate[index - 1])
  const next = cloneChatValue(db.promptTemplate[index + 1])
  const removed = cloneChatValue(db.promptTemplate[index])
  db.promptTemplate.splice(index, 1)
  let restored = false
  recordUndo(async () => {
    const items = template()
    if (!restored) {
      const after = items.findIndex(item => valuesEqual(item, next))
      const before = items.findIndex(item => valuesEqual(item, previous))
      const position = after >= 0 ? after : before >= 0 ? before + 1 : Math.min(index, items.length)
      items.splice(position, 0, cloneChatValue(removed))
      restored = true
    }
    await requestImmediateSave({ requireSuccess: true })
  }, language.promptBlockDeleted)
  void requestImmediateSave()
  return true
}

// Entries with IDs let undo merge with later menu edits.
const menuEntries = (keys: string[] = []) => keys.map(id => ({ id }))
const menuKeys = (entries: { id: string }[]) => entries.map(({ id }) => id)

function pluginState(name: string) {
  const db = DBState.db
  return cloneChatValue({
    plugin: db.plugins.find(plugin => plugin.name === name) ?? null,
    currentPluginProvider: db.currentPluginProvider,
    sidebarMenuOrder: menuEntries(db.sidebarMenuOrder),
    sidebarMenuHidden: menuEntries(db.sidebarMenuHidden),
    sidebarMenuPluginOwners: db.sidebarMenuPluginOwners,
    composerMenuOrder: menuEntries(db.composerMenuOrder),
    composerMenuHidden: menuEntries(db.composerMenuHidden),
  })
}

export async function deletePluginWithUndo(name: string): Promise<void> {
  const db = DBState.db
  const index = db.plugins.findIndex(plugin => plugin.name === name)
  if (index < 0) return
  const before = pluginState(name)
  removePluginMenuItems(DBState.db, name)
  if (DBState.db.currentPluginProvider === name) DBState.db.currentPluginProvider = ''
  db.plugins.splice(index, 1)
  const after = pluginState(name)
  const unloaded = loadPlugins()
  // Record before awaiting plugin teardown so a failed reload still permits recovery.
  recordPatchUndo({
    before,
    after,
    prepare: async () => {
      await unloaded.catch(() => {})
    },
    read: () => pluginState(name),
    write: async restored => {
      const { plugin, ...preferences } = restored
      Object.assign(DBState.db, preferences, {
        sidebarMenuOrder: menuKeys(preferences.sidebarMenuOrder),
        sidebarMenuHidden: menuKeys(preferences.sidebarMenuHidden),
        composerMenuOrder: menuKeys(preferences.composerMenuOrder),
        composerMenuHidden: menuKeys(preferences.composerMenuHidden),
      })
      if (!DBState.db.plugins.some(item => item.name === name)) {
        DBState.db.plugins.splice(Math.min(index, DBState.db.plugins.length), 0, plugin)
      }
      await loadPlugins()
      await requestImmediateSave({ requireSuccess: true })
    },
    message: language.pluginDeleted,
  })
  void requestImmediateSave()
  await unloaded
}
