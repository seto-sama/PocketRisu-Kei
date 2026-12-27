// @vitest-environment happy-dom
import { beforeEach, expect, it } from 'vitest'
import { DBState, settingsMenu, uiState } from '../stores.svelte'
import { describeScreen, listSettings } from './settingsAccess'
import { createInspector } from './inspect'
import type { Proposal } from './types'
import { SettingsRoute } from '../routing'
import type { character } from '../storage/database.svelte'
import { createHypaV3Preset } from '../process/memory/hypav3Preset'

const find = (id: string) => listSettings(DBState.db).find(field => field.id === id)

beforeEach(() => {
  Object.assign(DBState.db, { hypaV3Presets: [], ttsPresets: [], imageGenerationPresets: [] })
})

it('reads and writes settings rows the way their controls do', () => {
  const db = DBState.db
  // The memory switch also picks the memory algorithm, as the settings screen does.
  db.hypaV3 = false
  expect(find('hypa.enabled')?.value).toBe(false)
  find('hypa.enabled')!.set(true)
  expect([db.hypaV3, db.memoryAlgorithmType]).toEqual([true, 'hypaMemoryV3'])
  // A reversed box reports what it shows, not what it stores.
  db.showTranslationLoading = true
  expect(find('lang.showTranslationLoading')?.value).toBe(false)
  find('lang.showTranslationLoading')!.set(true)
  expect(db.showTranslationLoading).toBe(false)
  expect(find('acc.newMessageButtonStyle')?.choices).toContain('top-bar')
  // Rows the page draws itself, such as API keys, are never listed.
  expect(find('embedding.openaiKey')).toBeUndefined()
  // Rows of a missing preset must not fall back to the database root.
  db.hypaV3Presets = [createHypaV3Preset('A')]
  db.hypaV3PresetId = 0
  expect(find('hypa.alwaysToggleOn')).toBeDefined()
  db.hypaV3Presets = []
  expect(find('hypa.alwaysToggleOn')).toBeUndefined()
})

it('applies a preset setting only to the preset it was proposed for', async () => {
  const db = DBState.db
  db.hypaV3 = true
  db.hypaV3Presets = [createHypaV3Preset('A'), createHypaV3Preset('B')]
  db.hypaV3PresetId = 0
  const proposals: Proposal[] = []
  const tool = createInspector(
    null,
    () => ({ db, card: {} as character, settings: () => listSettings(db) }),
    () => {},
    proposals,
    () => {},
  )
  tool('list', { section: 'settings', offset: 0 })
  tool('propose_edit', { target: 'settings.hypa.alwaysToggleOn', value: 'true' })
  db.hypaV3PresetId = 1
  expect(await proposals[0].apply()).toBeNull()
  expect(db.hypaV3Presets.map(entry => entry.settings.alwaysToggleOn)).toEqual([false, false])
  // The active prompt preset is edited through its copy on the database, which switching replaces.
  Object.assign(db, { botPresets: [{ id: 'a' }, { id: 'b' }], activePromptPresetId: 'a', mainPrompt: 'same' })
  tool('list', { section: 'prompt', offset: 0 })
  tool('propose_edit', { target: 'prompt.mainPrompt', value: 'edited' })
  db.activePromptPresetId = 'b'
  expect(await proposals[1].apply()).toBeNull()
  db.activePromptPresetId = 'a'
  expect(await proposals[1].apply()).not.toBeNull()
  // Settings rows of that preset carry it too, while app-wide ones stay editable after a switch.
  const rows = listSettings(db)
  for (const id of ['prompt.sendChatAsSystem', 'prompt.hypaIntegration']) {
    expect(rows.find(field => field.id === id)?.preset).toBe('a')
  }
  expect(rows.find(field => field.id === 'hypa.enabled')?.preset).toBeUndefined()
})

it('describes the open settings tab and the row the user last touched', () => {
  uiState.settingsOpen = true
  settingsMenu.index = SettingsRoute.Accessibility
  settingsMenu.accessibility = 1
  expect(describeScreen('acc.newMessageButtonStyle')).toMatch(
    /^Settings · .+ · .+; last focused row settings\.acc\.newMessageButtonStyle$/,
  )
  uiState.settingsOpen = false
  expect(describeScreen(null)).toBe('Chat')
})
