// @vitest-environment happy-dom
import { flushSync } from 'svelte'
import { beforeEach, expect, it } from 'vitest'
import { bindPromptPresetToCurrentChat } from '../chatBindings'
import { changeChatTo } from '../globalApi.svelte'
import { resolveChatMaxContextTokens } from '../process/request/modelPresetBinding'
import { setChatPage } from './chatSelection.svelte'
import { getChatDatabase, startPromptPresetSync } from './chatPromptState.svelte'
import { changeToPreset, type Database } from './database.svelte'
import { makeTestChat } from './__testChat'
import { applyDatabaseDefaults } from './databaseDefaults'
import { DBState, selectCharacter, uiState } from '../stores.svelte'

let db: Database

function openChat(id: string) {
  changeChatTo(id)
  flushSync()
}

beforeEach(() => {
  DBState.db = {
    characters: [
      {
        chaId: 'a',
        name: 'Alpha',
        chats: [
          makeTestChat({ id: 'first', bindedBotPreset: 'one' }),
          makeTestChat({ id: 'second', bindedBotPreset: 'two', savedToggleValues: { toggle_mood: '1' } }),
          makeTestChat({ id: 'unbound' }),
        ],
      },
    ],
  } as unknown as Database
  db = DBState.db
  applyDatabaseDefaults(db)
  const [preset] = db.botPresets
  db.botPresets = ['one', 'two', 'three'].map(id => ({
    ...preset,
    id,
    mainPrompt: `prompt ${id}`,
    maxContext: id === 'one' ? 1000 : 2000,
  }))
  db.activePromptPresetId = 'three'
  uiState.settingsOpen = false
  selectCharacter(0)
  const stop = startPromptPresetSync()
  openChat('first')
  return stop
})

it('applies the binding without resetting live toggles', () => {
  expect(db.activePromptPresetId).toBe('one')
  openChat('second')
  expect(db.mainPrompt).toBe('prompt two')
  expect(db.globalChatVariables.toggle_mood).toBe('1')
  db.globalChatVariables.toggle_mood = '0'
  bindPromptPresetToCurrentChat('three')
  flushSync()
  expect(db.activePromptPresetId).toBe('three')
  expect(db.globalChatVariables.toggle_mood).toBe('0')
  openChat('unbound')
  expect(db.activePromptPresetId).toBe('three')
})

it('ignores disabled bindings', () => {
  db.showPresetInSidebar = false
  openChat('second')
  expect(db.activePromptPresetId).toBe('one')
})

it('keeps edits to each preset separate while settings are open', () => {
  uiState.settingsOpen = true
  db.temperature = 42
  flushSync()
  changeToPreset('two')
  flushSync()
  expect(db.activePromptPresetId).toBe('two')
  db.mainPrompt = 'edited'
  uiState.settingsOpen = false
  flushSync()
  expect(db.activePromptPresetId).toBe('one')
  expect(db.botPresets[1].mainPrompt).toBe('edited')
  openChat('second')
  expect(getChatDatabase(db.characters[0].chats[0]).temperature).toBe(42)
})

it('retains prompt, memory and toggle settings for a background chat', () => {
  const [first] = db.characters[0].chats
  const [memory] = db.hypaV3Presets
  db.hypaV3Presets = [memory, { ...memory, name: 'other' }]
  db.botPresets[1].hypaPresetIntegration = 'other'
  db.globalChatVariables.toggle_mood = 'first'
  flushSync()
  openChat('second')
  expect(db.hypaV3PresetId).toBe(1)
  expect(getChatDatabase(first)).toMatchObject({
    activePromptPresetId: 'one',
    mainPrompt: 'prompt one',
    hypaV3PresetId: 0,
    globalChatVariables: { toggle_mood: 'first' },
  })
  expect(resolveChatMaxContextTokens(first)).toBe(1000)
})

it('skips chats that are still loading', () => {
  const [character] = db.characters
  const loading = character.chats[2]
  loading._placeholder = true
  setChatPage(character, 2)
  flushSync()
  openChat('second')
  expect(getChatDatabase(loading).activePromptPresetId).toBe('two')
})
