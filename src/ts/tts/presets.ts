import {
  appendPresetItem,
  duplicatePresetItem,
  movePresetItem,
  normalizePresetIndex,
  removePresetItem,
} from '../preset/collection'
import { cloneStoredValue } from '../storage/cloneStoredValue'
import type { Database } from '../storage/databaseTypes'
import { createEntityId } from '../id'

export type TTSProvider = 'fishspeech' | 'elevenlab' | 'gptsovits' | 'VOICEVOX' | 'webspeech'
export type TTSSupportedLanguage =
  'auto' | 'auto_yue' | 'en' | 'zh' | 'ja' | 'yue' | 'ko' | 'all_zh' | 'all_ja' | 'all_yue' | 'all_ko'
export interface TTSPresetSettings {
  provider: TTSProvider
  apiKeyRefs: Partial<Record<'elevenlabs' | 'fishspeech', string>>
  elevenLabsKey: string
  fishAudioKey: string
  voicevoxUrl: string
  voice: string
  voicevox: { speaker: string; speedScale: number; pitchScale: number; intonationScale: number; volumeScale: number }
  gptSoVits: {
    url: string
    useReferenceAudio: boolean
    referenceAudioPath: string
    referenceAudioScript: string
    referenceAudioLanguage: TTSSupportedLanguage
    textLanguage: TTSSupportedLanguage
    topP: number
    temperature: number
    speed: number
    topK: number
    textSplitMethod: 'cut0' | 'cut1' | 'cut2' | 'cut3' | 'cut4' | 'cut5'
  }
  fishAudio: {
    engine: 's2.1-pro' | 's2.1-pro-free'
    model: { _id: string; title: string; description: string }
    chunkLength: number
    normalize: boolean
  }
}
export interface TTSPreset {
  id: string
  name: string
  settings: TTSPresetSettings
}
export type TTSPresetState = Pick<Database, 'ttsPresets' | 'ttsPresetId'>

function normalizeProvider(value: unknown): TTSProvider {
  return value === 'fishspeech' ||
    value === 'elevenlab' ||
    value === 'gptsovits' ||
    value === 'VOICEVOX' ||
    value === 'webspeech'
    ? value
    : 'fishspeech'
}

export function createDefaultTTSSettings(provider: TTSProvider = 'fishspeech'): TTSPresetSettings {
  return {
    provider,
    apiKeyRefs: {},
    elevenLabsKey: '',
    fishAudioKey: '',
    voicevoxUrl: '',
    voice: '',
    voicevox: { speaker: '', speedScale: 1, pitchScale: 0, intonationScale: 1, volumeScale: 1 },
    gptSoVits: {
      url: '',
      useReferenceAudio: false,
      referenceAudioPath: '',
      referenceAudioScript: '',
      referenceAudioLanguage: 'en',
      textLanguage: 'auto',
      topP: 1,
      temperature: 1,
      speed: 1,
      topK: 15,
      textSplitMethod: 'cut5',
    },
    fishAudio: {
      engine: 's2.1-pro',
      model: { _id: '', title: '', description: '' },
      chunkLength: 300,
      normalize: true,
    },
  }
}

function normalizeSettings(value: Partial<TTSPresetSettings> | undefined, legacyProvider?: unknown): TTSPresetSettings {
  const settings: Partial<TTSPresetSettings> = cloneStoredValue(value ?? {})
  const defaults = createDefaultTTSSettings(normalizeProvider(settings.provider ?? legacyProvider))
  return {
    ...defaults,
    ...settings,
    provider: defaults.provider,
    apiKeyRefs: settings.apiKeyRefs ?? defaults.apiKeyRefs,
    voicevox: { ...defaults.voicevox, ...settings.voicevox },
    gptSoVits: { ...defaults.gptSoVits, ...settings.gptSoVits },
    fishAudio: {
      ...defaults.fishAudio,
      ...settings.fishAudio,
      model: { ...defaults.fishAudio.model, ...settings.fishAudio?.model },
    },
  }
}

export function createTTSPreset(name: string, settings: TTSPresetSettings): TTSPreset {
  return { id: createEntityId(), name, settings: cloneStoredValue(settings) }
}

export function normalizeTTSPresetState(
  state: Partial<TTSPresetState>,
  labels: { defaultName: string; fallbackName: (index: number) => string },
): void {
  if (!Array.isArray(state.ttsPresets) || state.ttsPresets.length === 0) {
    state.ttsPresets = [createTTSPreset(labels.defaultName, createDefaultTTSSettings())]
  } else {
    state.ttsPresets = state.ttsPresets.map((preset, index) => {
      const legacyProvider = (preset as TTSPreset & { provider?: unknown })?.provider
      return {
        id: typeof preset?.id === 'string' && preset.id ? preset.id : createEntityId(),
        name: typeof preset?.name === 'string' && preset.name ? preset.name : labels.fallbackName(index),
        settings: normalizeSettings(preset?.settings, legacyProvider),
      }
    })
  }
  state.ttsPresetId = normalizePresetIndex(state.ttsPresetId, state.ttsPresets)
}

export function getActiveTTSPreset(state: TTSPresetState): TTSPreset {
  return state.ttsPresets[state.ttsPresetId]
}

export function getBoundTTSPreset(state: TTSPresetState, presetId?: string): TTSPreset | undefined {
  if (!presetId) return undefined
  return state.ttsPresets.find(preset => preset.id === presetId)
}

export function appendTTSPreset(state: TTSPresetState, preset: TTSPreset): number {
  const result = appendPresetItem(state.ttsPresets, preset)
  state.ttsPresets = result.items
  state.ttsPresetId = result.selectedIndex
  return state.ttsPresetId
}

export function duplicateTTSPreset(state: TTSPresetState, index: number, copyLabel: string): boolean {
  const result = duplicatePresetItem(state.ttsPresets, index, source =>
    createTTSPreset(`${source.name} ${copyLabel}`, source.settings),
  )
  if (!result.changed) return false
  state.ttsPresets = result.items
  state.ttsPresetId = result.selectedIndex
  return result.changed
}

export function removeTTSPreset(state: TTSPresetState, index: number): boolean {
  const result = removePresetItem(state.ttsPresets, state.ttsPresetId, index)
  if (!result.changed) return false
  state.ttsPresets = result.items
  state.ttsPresetId = result.selectedIndex
  return result.changed
}

export function moveTTSPreset(state: TTSPresetState, fromIndex: number, toIndex: number): boolean {
  const result = movePresetItem(state.ttsPresets, state.ttsPresetId, fromIndex, toIndex)
  if (!result.changed) return false
  state.ttsPresets = result.items
  state.ttsPresetId = result.selectedIndex
  return result.changed
}
