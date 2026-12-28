import { beforeEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({
  DBState: { db: {} as ReturnType<typeof makeDatabase> },
  save: vi.fn(),
  loadPlugins: vi.fn(async () => {}),
}))
vi.mock('./stores.svelte', () => ({ DBState: mocks.DBState }))
vi.mock('./storage/databaseSave.svelte', () => ({ requestImmediateSave: mocks.save }))
vi.mock('./alert.svelte', () => ({ notifySuccess: vi.fn(), notifyError: vi.fn() }))
vi.mock('svelte-sonner', () => ({ toast: { dismiss: vi.fn() } }))
vi.mock('./plugins/plugins.svelte', () => ({ loadPlugins: mocks.loadPlugins }))

import { deleteModuleWithUndo, deletePluginWithUndo, deletePromptBlockWithUndo } from './settingsUndo'
import { clearUndoHistory, undoLastAction } from './undo'

beforeEach(() => {
  clearUndoHistory()
  vi.clearAllMocks()
  mocks.DBState.db = makeDatabase()
})

function makeDatabase() {
  return {
    modules: [
      { id: 'module-1', name: 'one' },
      { id: 'module-2', name: 'two' },
    ],
    enabledModules: ['module-1', 'module-2'],
    personaEnabledModules: { persona: ['module-1'] },
    moduleModelBindings: { 'module-1': 'model' },
    characters: [
      {
        chaId: 'character-1',
        name: 'name',
        modules: ['module-1'],
        chats: [{ id: 'chat', modules: ['module-1', 'module-2'] }],
      },
    ],
    activePromptPresetId: 'preset-1',
    botPresets: [{ id: 'preset-1', promptTemplate: [] }, { id: 'preset-2' }],
    promptTemplate: [
      { type: 'plain', role: 'system', text: 'first' },
      { type: 'chat', rangeStart: 0, rangeEnd: 'end' },
    ],
    plugins: [
      { name: 'plugin-1', script: 'code', enabled: true },
      { name: 'plugin-2', script: 'other' },
    ],
    currentPluginProvider: 'plugin-1',
    sidebarMenuOrder: ['home', 'plugin-menu', 'other-menu'],
    sidebarMenuHidden: ['plugin-menu'],
    sidebarMenuPluginOwners: { 'plugin-menu': 'plugin-1', 'other-menu': 'plugin-2', 'chat-menu': 'plugin-1' },
    composerMenuOrder: ['chat-menu', 'other-menu'],
    composerMenuHidden: ['chat-menu', 'other-menu'],
    pluginCustomStorage: { userData: 'keep me' },
  }
}

describe('settings action undo', () => {
  it('restores a module and every removed binding while preserving other module and character edits', async () => {
    const db = mocks.DBState.db
    const original = structuredClone(db)
    deleteModuleWithUndo('module-1')
    expect(db.enabledModules).toEqual(['module-2'])
    expect(db.characters[0].chats[0].modules).toEqual(['module-2'])
    db.modules[0].name = 'renamed other module'
    db.characters[0].name = 'renamed character'
    expect(await undoLastAction()).toBe(true)
    expect(db.modules.map(module => module.name)).toEqual(['one', 'renamed other module'])
    expect(db.enabledModules).toEqual(original.enabledModules)
    expect(db.personaEnabledModules).toEqual(original.personaEnabledModules)
    expect(db.moduleModelBindings).toEqual(original.moduleModelBindings)
    expect(db.characters[0].modules).toEqual(['module-1'])
    expect(db.characters[0].chats[0].modules).toEqual(['module-1', 'module-2'])
    expect(db.characters[0].name).toBe('renamed character')
  })

  it('restores prompt blocks to their original preset after switching presets', async () => {
    const db = mocks.DBState.db
    const original = structuredClone(db.promptTemplate)
    deletePromptBlockWithUndo(0)
    db.botPresets[0].promptTemplate = structuredClone(db.promptTemplate)
    db.activePromptPresetId = 'preset-2'
    db.promptTemplate = [{ type: 'plain', role: 'system', text: 'another preset' }]
    expect(await undoLastAction()).toBe(true)
    expect(db.botPresets[0].promptTemplate).toEqual(original)
    expect(db.promptTemplate).toEqual([{ type: 'plain', role: 'system', text: 'another preset' }])
  })

  it('restores a prompt block without replacing blocks edited after deletion', async () => {
    const db = mocks.DBState.db
    deletePromptBlockWithUndo(1)
    db.promptTemplate[0].text = 'new edit'
    expect(await undoLastAction()).toBe(true)
    expect(db.promptTemplate).toHaveLength(2)
    expect(db.promptTemplate[0].text).toBe('new edit')
  })

  it('restores a plugin, provider and menu preferences and reloads its runtime without touching stored data', async () => {
    const db = mocks.DBState.db
    const original = structuredClone(db)
    await deletePluginWithUndo('plugin-1')
    expect(db.plugins.map(plugin => plugin.name)).toEqual(['plugin-2'])
    expect(db.currentPluginProvider).toBe('')
    expect(db.sidebarMenuOrder).toEqual(['home', 'other-menu'])
    expect(db.composerMenuOrder).toEqual(['other-menu'])
    expect(db.composerMenuHidden).toEqual(['other-menu'])
    db.plugins[0].script = 'edited another plugin'
    db.pluginCustomStorage.userData = 'changed data'
    db.sidebarMenuHidden = ['home']
    db.composerMenuHidden = ['other-menu', 'new-menu']
    expect(await undoLastAction()).toBe(true)
    expect(db.plugins[0]).toEqual(original.plugins[0])
    expect(db.plugins[1].script).toBe('edited another plugin')
    expect(db.currentPluginProvider).toBe('plugin-1')
    expect(db.sidebarMenuOrder).toEqual(original.sidebarMenuOrder)
    expect(db.sidebarMenuHidden.toSorted()).toEqual(['home', 'plugin-menu'])
    expect(db.sidebarMenuPluginOwners).toEqual(original.sidebarMenuPluginOwners)
    expect(db.composerMenuOrder).toEqual(original.composerMenuOrder)
    expect(db.composerMenuHidden.toSorted()).toEqual(['chat-menu', 'new-menu', 'other-menu'])
    expect(db.pluginCustomStorage.userData).toBe('changed data')
  })
})
