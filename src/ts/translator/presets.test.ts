import { describe, expect, it, vi } from 'vitest'

const { decodeFile } = vi.hoisted(() => ({
  decodeFile: vi.fn(),
}))

vi.mock('src/ts/util', () => ({
  checkPersonaBinded: () => null,
}))

vi.mock('src/ts/storage/client', () => ({ forageStorage: { decodeFile } }))

import {
  createTranslatorPreset,
  duplicateTranslatorPreset,
  getCurrentTranslatorPresetFromState,
  normalizeTranslatorPresetState,
  type TranslatorPresetStateLike,
} from './presets'

describe('normalizeTranslatorPresetState', () => {
  it('clamps invalid preset ids and syncs the selected prompt', () => {
    const state: TranslatorPresetStateLike = {
      translatorPrompt: 'legacy',
      translatorPresets: [
        {
          name: 'Fast',
          prompt: 'Fast preset',
          maxResponse: 128,
        },
      ],
      translatorPresetId: 99,
    }
    normalizeTranslatorPresetState(state)
    expect(state.translatorPresetId).toBe(0)
    expect(state.translatorPrompt).toBe('Fast preset')
    expect(state.translatorPresets?.[0]).toEqual(
      expect.objectContaining({
        id: expect.any(String),
        name: 'Fast',
        maxResponse: 128,
      }),
    )
  })

  it('keeps stable preset ids when presets are edited or reordered', () => {
    const first = createTranslatorPreset('First')
    const second = createTranslatorPreset('Second')
    first.prompt = 'Edited prompt'
    const state: TranslatorPresetStateLike = {
      translatorPresets: [second, first],
      translatorPresetId: 1,
    }
    normalizeTranslatorPresetState(state)
    expect(state.translatorPresets?.map(preset => (preset as { id: string }).id)).toEqual([second.id, first.id])
  })
})

describe('translator preset collection operations', () => {
  it('reads the current preset without mutating legacy fields', () => {
    const state = normalizeTranslatorPresetState({ translatorPrompt: 'legacy' })
    expect(getCurrentTranslatorPresetFromState(Object.freeze(state)).prompt).toBe('legacy')
  })

  it('duplicates translator fields with a new stable id and syncs legacy fields', () => {
    const first = createTranslatorPreset('First', { prompt: 'first', tagIds: ['tag-a'] })
    const state = {
      translatorPresets: [first],
      translatorPresetId: 0,
      translatorPrompt: '',
    }
    const duplicate = duplicateTranslatorPreset(state, 0, 'Copy')
    expect(state.translatorPresetId).toBe(1)
    expect(duplicate?.name).toBe('First Copy')
    expect(duplicate?.id).not.toBe(first.id)
    expect(duplicate?.tagIds).toEqual(['tag-a'])
    expect(duplicate?.tagIds).not.toBe(first.tagIds)
    expect(state.translatorPrompt).toBe('first')
  })
})
