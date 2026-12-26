import { describe, expect, it } from 'vitest'
import { createDefaultTTSSettings, createTTSPreset, getBoundTTSPreset, type TTSPresetState } from './presets'
import { duplicateIndexedPreset } from '../preset/indexedPresets'

describe('TTS presets', () => {
  it('copies nested provider settings and resolves bindings by stable id', () => {
    const settings = createDefaultTTSSettings('gptsovits')
    settings.gptSoVits.temperature = 0.4
    const state: TTSPresetState = {
      ttsPresets: [createTTSPreset('Voice', settings)],
      ttsPresetId: 0,
    }
    state.ttsPresets[0].settings = new Proxy(state.ttsPresets[0].settings, {})
    duplicateIndexedPreset(state, 'ttsPresets', 0, 'Copy')
    state.ttsPresets[1].settings.gptSoVits.temperature = 0.8
    expect(state.ttsPresets[0].settings.gptSoVits.temperature).toBe(0.4)
    expect(getBoundTTSPreset(state, state.ttsPresets[0].id)?.name).toBe('Voice')
    expect(getBoundTTSPreset(state, 'missing')).toBeUndefined()
  })
})
