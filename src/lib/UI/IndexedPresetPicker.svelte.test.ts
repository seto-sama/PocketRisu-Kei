// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushSync, tick } from 'svelte'
import { cleanupMounted, mountTest } from 'src/lib/__testMount'
import { language } from 'src/lang'

vi.mock('src/ts/alert.svelte', () => ({
  alertConfirm: vi.fn(async () => true),
  alertConfirmMulti: vi.fn(async () => 0),
  alertInput: vi.fn(async () => 'New tag'),
  notifyError: vi.fn(),
  notifySuccess: vi.fn(),
}))
vi.mock('src/ts/util', () => ({ sortableOptions: {} }))
vi.mock('src/ts/parser/htmlSanitize', () => ({ parseMarkdownSafe: (text: string) => text }))
vi.mock('src/ts/globalApi.svelte', () => ({ requestImmediateSave: vi.fn() }))
vi.mock('src/ts/preset/transfer', () => ({ exportPreset: vi.fn(), importPresets: vi.fn() }))
vi.mock('src/ts/undo', () => ({ recordPatchUndo: vi.fn() }))

import { alertConfirmMulti, notifyError } from 'src/ts/alert.svelte'
import { importPresets } from 'src/ts/preset/transfer'
import { DBState } from 'src/ts/stores.svelte'
import IndexedPresetPicker from './IndexedPresetPicker.svelte'

const kinds = ['translator', 'hypaV3', 'imageGeneration', 'tts'] as const
type Kind = (typeof kinds)[number]

const rows = () => [...document.querySelectorAll<HTMLElement>('.preset-picker-item')]

function clickAction(label: string, root: ParentNode = document) {
  root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click()
}

function mountPicker(kind: Kind, props: Record<string, unknown> = {}) {
  const state = $state({ kind, open: true, ...props })
  mountTest(IndexedPresetPicker, { target: document.body, props: state })
  flushSync()
  return state
}

beforeEach(() => {
  vi.clearAllMocks()
  window.matchMedia ??= vi.fn(() => ({ matches: true, addEventListener() {}, removeEventListener() {} })) as never
  const preset = (id: string) => ({ id, name: id, prompt: `prompt ${id}`, settings: { value: id } })
  DBState.db = Object.fromEntries(
    kinds.flatMap(kind => [
      [`${kind}Presets`, [preset('first'), preset('second')]],
      [`${kind}PresetId`, 0],
    ]),
  ) as never
})
afterEach(cleanupMounted)

describe('index-selected preset picker', () => {
  it('selects a translator, syncs the legacy prompt and closes', () => {
    const picker = mountPicker('translator')
    rows()[1].click()
    expect(DBState.db.translatorPresetId).toBe(1)
    expect(DBState.db.translatorPrompt).toBe('prompt second')
    expect(picker.open).toBe(false)
  })

  it.each(kinds)('creates a preset, selects it and closes for %s', kind => {
    const picker = mountPicker(kind)
    clickAction(language.presetCreateNew)
    expect(DBState.db[`${kind}Presets`]).toHaveLength(3)
    expect(DBState.db[`${kind}PresetId`]).toBe(2)
    expect(picker.open).toBe(false)
  })

  it('keeps the copy selected and the picker open after deleting the original', async () => {
    const onAdded = vi.fn()
    const onDeleted = vi.fn()
    const picker = mountPicker('translator', { onAdded, onDeleted })
    const db = DBState.db
    const [original, second] = db.translatorPresets
    original.tagIds = ['tag']
    clickAction(language.presetDuplicate, rows()[0])
    const copy = db.translatorPresets[2]
    expect(copy.name).toBe(`first ${language.copy}`)
    expect(copy.id).not.toBe(original.id)
    expect(copy.tagIds).toEqual(['tag'])
    expect(copy.tagIds).not.toBe(original.tagIds)
    expect(db.translatorPresetId).toBe(2)
    expect(db.translatorPrompt).toBe('prompt first')
    expect(onAdded).toHaveBeenCalledWith(copy)
    await tick()
    vi.mocked(alertConfirmMulti).mockResolvedValueOnce(1)
    clickAction(language.presetDeleteAction, rows()[0])
    await expect.poll(() => db.translatorPresets).toEqual([second, copy])
    expect(db.translatorPresetId).toBe(1)
    expect(onDeleted).toHaveBeenCalledWith(original)
    expect(picker.open).toBe(true)
  })

  it('refuses to delete the last preset', () => {
    DBState.db.ttsPresets = DBState.db.ttsPresets.slice(0, 1)
    mountPicker('tts')
    clickAction(language.presetDeleteAction, rows()[0])
    expect(DBState.db.ttsPresets).toHaveLength(1)
    expect(notifyError).toHaveBeenCalledWith(language.errors.onlyOnePreset)
  })

  it('hands the choice to the owner instead of changing the global selection', () => {
    const onSelect = vi.fn()
    mountPicker('imageGeneration', { onSelect })
    rows()[1].click()
    expect(onSelect).toHaveBeenCalledWith(1)
    expect(DBState.db.imageGenerationPresetId).toBe(0)
  })

  it('reports an import while staying open', async () => {
    const onAdded = vi.fn()
    const imported = { id: 'imported', name: 'imported' }
    vi.mocked(importPresets).mockResolvedValue(imported as never)
    const picker = mountPicker('translator', { onAdded })
    clickAction(language.presetImport)
    await expect.poll(() => onAdded).toHaveBeenCalledWith(imported)
    expect(importPresets).toHaveBeenCalledWith('translator')
    expect(picker.open).toBe(true)
  })

  it('creates tags and removes them from a preset without deleting it', async () => {
    mountPicker('hypaV3')
    clickAction(language.presetNewTag)
    await expect.poll(() => DBState.db.hypaV3PresetTags?.[0]?.name).toBe('New tag')
    const [tag] = DBState.db.hypaV3PresetTags!
    DBState.db.hypaV3Presets[0].tagIds = [tag.id]
    await tick()
    expect(rows()).toHaveLength(1)
    clickAction(language.presetDeleteAction, rows()[0])
    await expect.poll(() => rows()).toHaveLength(0)
    expect(DBState.db.hypaV3Presets.map(preset => preset.id)).toEqual(['first', 'second'])
  })
})
