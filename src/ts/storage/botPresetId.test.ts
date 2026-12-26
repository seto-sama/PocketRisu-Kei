import { describe, test, expect, beforeEach, vi } from 'vitest'
import { createHypaV3Preset } from '../process/memory/hypav3Preset'
import * as databaseModule from './database.svelte'
import { exportPreset } from '../preset/transfer'
import { DBState } from '../stores.svelte'
import { forageStorage, requestImmediateSave } from '../globalApi.svelte'
import { downloadFile } from '../download'
import { notifySuccess } from '../alert.svelte'

vi.mock('../stores.svelte', () => ({
  DBState: { db: {} },
  selIdState: { selId: -1 },
}))

vi.mock('../globalApi.svelte', () => ({
  forageStorage: { encodeFile: vi.fn(async () => Uint8Array.of(1, 2)) },
  requestImmediateSave: vi.fn(async () => {}),
  saveAsset: () => Promise.resolve(''),
}))

vi.mock('../download', () => ({ downloadFile: vi.fn(async () => {}) }))

vi.mock('./client', () => ({ forageStorage: {} }))

vi.mock('../alert.svelte', () => ({
  notifySuccess: vi.fn(),
  alertError: () => {},
}))

vi.mock('../../lang', () => ({
  language: {},
  changeLanguage: () => {},
}))

const {
  createBotPresetTemplate,
  changeToPreset,
  copyPreset,
  getActiveBotPreset,
  saveCurrentPreset,
  setDatabase,
  setDatabaseLite,
  setPreset,
} = databaseModule

function makePreset(id: string, name: string) {
  return { ...createBotPresetTemplate(), id, name }
}

beforeEach(() => {
  const db = {
    botPresets: [makePreset('id-a', 'A'), makePreset('id-b', 'B'), makePreset('id-c', 'C')],
    activePromptPresetId: 'id-b',
  } as databaseModule.Database
  setDatabase(db)
  vi.clearAllMocks()
})

describe('legacy prompt-preset model fields', () => {
  test('does not apply main or sub model selection from a prompt preset', () => {
    const db = Object.assign(DBState.db, { aiModel: 'current-main', subModel: 'current-sub' })
    const legacy = {
      ...makePreset('legacy', 'Legacy'),
      aiModel: 'legacy-main',
      subModel: 'legacy-sub',
    }
    setPreset(db, legacy)
    expect(db.aiModel).toBe('current-main')
    expect(db.subModel).toBe('current-sub')
  })

  test('preserves unknown serialized fields without replacing their values', () => {
    const db = {
      botPresets: [
        {
          ...makePreset('legacy', 'Legacy'),
          aiModel: 'legacy-main',
          subModel: 'legacy-sub',
          futureField: { enabled: true },
        },
      ],
      activePromptPresetId: 'legacy',
    }
    setDatabase(db as unknown as databaseModule.Database)
    Object.assign(db, { aiModel: 'current-main', subModel: 'current-sub' })
    saveCurrentPreset()
    expect(db.botPresets[0].aiModel).toBe('legacy-main')
    expect(db.botPresets[0].subModel).toBe('legacy-sub')
    expect(db.botPresets[0].futureField).toEqual({ enabled: true })
  })
})

test('resets fields missing from an older prompt preset to defaults', () => {
  const db = DBState.db
  Object.assign(db, { temperature: 20, maxResponse: 999, top_k: 40, min_p: 0.1 })
  setPreset(db, { id: 'old', name: 'Old' } as databaseModule.botPreset)
  expect(db).toMatchObject({
    temperature: 80,
    maxResponse: 500,
    top_k: 0,
    min_p: 0,
  })
})

describe('active prompt preset IDs', () => {
  test('keeps the selected preset through reorder, edits, and duplication', () => {
    DBState.db.botPresets = [DBState.db.botPresets[2], DBState.db.botPresets[0], DBState.db.botPresets[1]]
    DBState.db.mainPrompt = 'edited prompt for B'
    saveCurrentPreset()
    expect(DBState.db.activePromptPresetId).toBe('id-b')
    expect(getActiveBotPreset()?.id).toBe('id-b')
    expect(DBState.db.botPresets.find(preset => preset.id === 'id-b').mainPrompt).toBe('edited prompt for B')
    expect(DBState.db.botPresets.find(preset => preset.id === 'id-a').mainPrompt).not.toBe('edited prompt for B')
    const copyId = copyPreset(2)
    expect(copyId).toBeTruthy()
    expect(copyId).not.toBe('id-b')
    changeToPreset(copyId!)
    expect(DBState.db.activePromptPresetId).toBe(copyId)
    expect(DBState.db.mainPrompt).toBe('edited prompt for B')
  })

  test('validates a target before saving and preserves edits when switching or reselecting', () => {
    DBState.db.mainPrompt = 'edited prompt for B'
    changeToPreset('missing')
    expect(DBState.db.activePromptPresetId).toBe('id-b')
    expect(getActiveBotPreset()?.mainPrompt).not.toBe('edited prompt for B')
    changeToPreset('id-c')
    expect(DBState.db.activePromptPresetId).toBe('id-c')
    expect(DBState.db.botPresets.find(preset => preset.id === 'id-b').mainPrompt).toBe('edited prompt for B')
    DBState.db.mainPrompt = 'edited prompt for C'
    changeToPreset('id-c')
    expect(DBState.db.activePromptPresetId).toBe('id-c')
    expect(DBState.db.mainPrompt).toBe('edited prompt for C')
    expect(DBState.db.botPresets.find(preset => preset.id === 'id-c').mainPrompt).toBe('edited prompt for C')
  })
})

test('exports an edited preset snapshot without waiting for unrelated database saves', async () => {
  let finishEncoding!: () => void
  vi.mocked(forageStorage.encodeFile).mockImplementationOnce(async (_format, preset) => {
    await new Promise<void>(resolve => {
      finishEncoding = resolve
    })
    return new TextEncoder().encode(JSON.stringify(preset))
  })
  DBState.db.mainPrompt = 'prompt at export'
  const pending = exportPreset('prompt', 1)
  expect(requestImmediateSave).not.toHaveBeenCalled()
  expect(downloadFile).not.toHaveBeenCalled()
  expect(notifySuccess).not.toHaveBeenCalled()
  DBState.db.botPresets = [DBState.db.botPresets[2], DBState.db.botPresets[0], DBState.db.botPresets[1]]
  DBState.db.mainPrompt = 'later edit'
  saveCurrentPreset()
  finishEncoding()
  await pending
  const [name, data] = vi.mocked(downloadFile).mock.calls[0]
  expect(name).toBe('B_preset.risup')
  expect(JSON.parse(new TextDecoder().decode(data as Uint8Array))).toMatchObject({
    id: 'id-b',
    name: 'B',
    mainPrompt: 'prompt at export',
  })
  expect(getActiveBotPreset()?.mainPrompt).toBe('later edit')
})

describe('prompt preset Hypa integration', () => {
  function setup() {
    const db = {} as databaseModule.Database
    setDatabase(db)
    db.hypaV3Presets = ['Default', 'Story memory', 'Story memory'].map(name => createHypaV3Preset(name))
    db.hypaV3PresetId = 0
    return db
  }

  test('persists the link and selects the first matching memory preset when switching back', () => {
    const db = setup()
    db.hypaPresetIntegration = 'Story memory'
    saveCurrentPreset()
    const saved = getActiveBotPreset()!
    expect(saved.hypaPresetIntegration).toBe('Story memory')
    setPreset(db, { ...makePreset('other', 'Other'), hypaPresetIntegration: 'Default' })
    expect(db.hypaV3PresetId).toBe(0)
    setPreset(db, saved)
    expect(db.hypaV3PresetId).toBe(1)
  })

  test.each(['', 'Missing', 'story memory', ' Story memory', undefined])(
    'keeps the selected memory preset for an empty or unmatched link (%s)',
    name => {
      const db = setup()
      db.hypaV3PresetId = 1
      db.hypaPresetIntegration = 'Default'
      setPreset(db, { ...makePreset('other', 'Other'), hypaPresetIntegration: name })
      expect(db.hypaV3PresetId).toBe(1)
      expect(db.hypaPresetIntegration).toBe(name ?? '')
    },
  )
})

describe('prompt preset selection normalization', () => {
  test.each([
    { kind: 'full', install: setDatabase },
    { kind: 'lite', install: setDatabaseLite },
  ])('$kind install normalizes absent, empty, and dangling selection IDs', ({ install }) => {
    const makeDatabase = (selection?: string) =>
      ({
        botPresets: [makePreset('id-a', 'A'), makePreset('id-b', 'B')],
        ...(selection === undefined ? {} : { activePromptPresetId: selection }),
      }) as databaseModule.Database
    const missingSelection = makeDatabase()
    Object.assign(missingSelection, { botPresetsId: 1 })
    install(missingSelection)
    expect(missingSelection.activePromptPresetId).toBe('id-a')
    expect(missingSelection).not.toHaveProperty('botPresetsId')
    const noSelection = makeDatabase('')
    install(noSelection)
    expect(noSelection.activePromptPresetId).toBe('')
    const danglingSelection = makeDatabase('deleted-id')
    install(danglingSelection)
    expect(danglingSelection.activePromptPresetId).toBe('')
    expect(danglingSelection.botPresets.map(preset => preset.id)).toEqual(['id-a', 'id-b'])
  })
})
