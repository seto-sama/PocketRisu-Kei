// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { flushSync } from 'svelte'
import { cleanupMounted, createTarget, mountTest } from 'src/lib/__testMount'
import type { Database } from 'src/ts/storage/database.svelte'
import { setDatabase } from 'src/ts/storage/database.svelte'
import { settingsPages } from 'src/ts/setting/settingsMap'
import { checkCondition } from 'src/ts/setting/utils'
import { DBState, settingsMenu } from 'src/ts/stores.svelte'
import DisplaySettings from './Pages/DisplaySettings.svelte'
import HotkeySettings from './Pages/HotkeySettings.svelte'
import ModelPresetOptions from './Pages/Model/ModelPresetOptions.svelte'
import OtherBotSettings from './Pages/OtherBotSettings.svelte'
import PromptPresetSettings from './Pages/PromptPresetSettings.svelte'

vi.stubGlobal('speechSynthesis', { getVoices: () => [] })
vi.stubGlobal('fetch', async () => new Response('[]'))
afterEach(cleanupMounted)

const tts = (provider: Database['ttsPresets'][number]['settings']['provider']) => (db: Database) => {
  db.ttsEnabled = true
  Object.assign(db.ttsPresets[0].settings, { provider, fishAudioKey: 'k', elevenLabsKey: 'k', voicevoxUrl: 'http://x' })
}
const image = (sdProvider: string, NAIImgModel: string) => (db: Database) =>
  Object.assign(db.imageGenerationPresets[0].settings, { sdProvider, NAIImgModel })
const memory = (hypaModel: Database['hypaModel']) => (db: Database) => Object.assign(db, { hypaV3: true, hypaModel })

it.each([
  ['display', DisplaySettings, 0],
  ['display', DisplaySettings, 1],
  ['display', DisplaySettings, 2],
  ['display', DisplaySettings, 3],
  ['hotkey', HotkeySettings, 0],
  ['hotkey', HotkeySettings, 1],
  ['hotkey', HotkeySettings, 2],
  ['modelPreset', ModelPresetOptions, 2],
  ['promptPreset', PromptPresetSettings, 0],
  ['otherBots', OtherBotSettings, 0, memory('openai3small')],
  ['otherBots', OtherBotSettings, 0, memory('voyage4large')],
  ['otherBots', OtherBotSettings, 0, memory('custom')],
  ['otherBots', OtherBotSettings, 1, tts('fishspeech')],
  ['otherBots', OtherBotSettings, 1, tts('elevenlab')],
  ['otherBots', OtherBotSettings, 1, tts('VOICEVOX')],
  ['otherBots', OtherBotSettings, 1, tts('gptsovits')],
  ['otherBots', OtherBotSettings, 1, tts('webspeech')],
  ['otherBots', OtherBotSettings, 2, image('novelai', 'nai-diffusion-5-full')],
  ['otherBots', OtherBotSettings, 2, image('comfyui', '')],
] as const)(
  '%s draws a control for every mapped setting',
  async (key, Page, tab, configure?: (db: Database) => void) => {
    setDatabase({} as Database)
    configure?.(DBState.db)
    const page = settingsPages[key]
    settingsMenu[page.menuKey] = tab
    const target = createTarget()
    mountTest(Page, { target })
    flushSync()

    const missing = () =>
      page.tabs[tab].sections!.flatMap(section => {
        const ctx = { db: DBState.db, target: section.target?.(DBState.db) }
        return section.items
          .filter(item => checkCondition(section, ctx) && checkCondition(item, ctx))
          .filter(
            item =>
              !target.querySelector(
                `[data-setting-id="${item.id}"] :is(button, input, select, textarea, [role=slider])`,
              ),
          )
          .map(item => item.id)
      })
    await vi.waitFor(() => expect(missing()).toEqual([]))
  },
)

it('opens the setting linked from a description', async () => {
  setDatabase({} as Database)
  settingsMenu.display = 1
  const target = createTarget()
  target.classList.add('rs-setting-cont')
  mountTest(DisplaySettings, { target })
  flushSync()
  const row = target.querySelector('[data-setting-id="display.unformatQuotes"]')!
  expect(row.textContent).not.toContain('{{setting}}')
  row.querySelector<HTMLButtonElement>('p button')!.click()
  await vi.waitFor(() =>
    expect(target.querySelector('[data-setting-id="display.textTheme"][data-setting-highlight]')).not.toBeNull(),
  )
})

it('respects each slider’s limits for typed values', () => {
  setDatabase({} as Database)
  const target = createTarget()
  mountTest(DisplaySettings, { target })
  const type = (tab: number, id: string, text: string) => {
    settingsMenu.display = tab
    flushSync()
    const input = target.querySelector<HTMLInputElement>(`[data-setting-id="${id}"] input`)!
    input.dispatchEvent(new Event('focus'))
    input.value = text
    input.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
    return input
  }
  const opacity = type(2, 'display.glassOpacity', '350')
  expect(DBState.db.glassOpacity).toBe(100)
  expect(opacity.value).toBe('350')
  opacity.dispatchEvent(new Event('blur'))
  expect(opacity.value).toBe('100')

  type(2, 'display.radiusScale', '2')
  expect(DBState.db.radiusScale).toBe(1.5)

  type(1, 'display.zoomsize', '250')
  expect(DBState.db.zoomsize).toBe(250)
})

it('leaves no setting row outside the map, where search cannot find it', () => {
  const pages = import.meta.glob<string>('./Pages/**/*.svelte', { query: '?raw', import: 'default', eager: true })
  const handWritten = Object.entries(pages).filter(([, source]) =>
    /<SettingRow\b|<SettingLayout\s+variant="row"/.test(source),
  )
  // These edit one chosen preset or persona, or only appear inside a popup or filter.
  expect(handWritten.map(([path]) => path).sort()).toEqual([
    './Pages/AdminStatsSettings.svelte',
    './Pages/Model/ModelPresetBasicInfo.svelte',
    './Pages/Model/ModelPresetSettings.svelte',
    './Pages/NovelAIReferenceList.svelte',
    './Pages/PersonaSettings.svelte',
    './Pages/SystemLogsPanel.svelte',
  ])
})
