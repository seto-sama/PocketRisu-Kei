import { getApiKey } from '../preset/apiKeyPool'
import { getActiveTTSPreset } from '../tts/presets'
import type { Database } from '../storage/database.svelte'
import type { SettingContext, SettingItem, SettingMeta, SettingOptions } from './types'

export type TTSSettings = Database['ttsPresets'][number]['settings']
type KeyedProvider = 'elevenlabs' | 'fishspeech'

export const ttsPresetSettings = (db: Database) => getActiveTTSPreset(db)?.settings

export function ttsApiKey(settings: TTSSettings, provider: KeyedProvider) {
  const direct = provider === 'elevenlabs' ? settings.elevenLabsKey : settings.fishAudioKey
  return (getApiKey(settings.apiKeyRefs[provider])?.key ?? direct).trim()
}

const enabled = ({ db }: SettingContext) => db.ttsEnabled
const when =
  (provider: TTSSettings['provider'], ready: (settings: TTSSettings) => unknown = () => true) =>
  ({ db, target }: SettingContext) => {
    const settings = target as TTSSettings | undefined
    return db.ttsEnabled && settings?.provider === provider && !!ready(settings)
  }
const fishReady = when('fishspeech', settings => ttsApiKey(settings, 'fishspeech'))
const voicevoxReady = when('VOICEVOX', settings => settings.voicevoxUrl.trim())
const gptSoVits = when('gptsovits')
const referenceAudio = when('gptsovits', settings => settings.gptSoVits.useReferenceAudio)

const wideNumber: SettingOptions = { inputClassName: 'w-(--risu-control-width)' }
const speechLanguages: SettingOptions = {
  selectOptions: [
    { value: 'auto', labelKey: 'ttsLanguageMultiMixed' },
    { value: 'auto_yue', labelKey: 'ttsLanguageMultiMixedCantonese' },
    { value: 'en', labelKey: 'ttsLanguageEnglish' },
    { value: 'zh', labelKey: 'ttsLanguageChineseEnglishMixed' },
    { value: 'ja', labelKey: 'ttsLanguageJapaneseEnglishMixed' },
    { value: 'yue', labelKey: 'ttsLanguageCantoneseEnglishMixed' },
    { value: 'ko', labelKey: 'ttsLanguageKoreanEnglishMixed' },
    { value: 'all_zh', labelKey: 'ttsLanguageChinese' },
    { value: 'all_ja', labelKey: 'ttsLanguageJapanese' },
    { value: 'all_yue', labelKey: 'ttsLanguageCantonese' },
    { value: 'all_ko', labelKey: 'ttsLanguageKorean' },
  ],
}

export const ttsGeneralItems: SettingItem[] = [
  { id: 'tts.enabled', type: 'check', labelKey: 'ttsEnable', helpKey: 'ttsEnable', bindKey: 'ttsEnabled' },
  {
    id: 'tts.autoSpeech',
    type: 'check',
    labelKey: 'ttsAutoSpeech',
    helpKey: 'ttsAutoSpeech',
    bindKey: 'ttsAutoSpeech',
    condition: enabled,
  },
  {
    id: 'tts.readOnlyQuoted',
    type: 'check',
    labelKey: 'ttsReadOnlyQuoted',
    helpKey: 'ttsReadOnlyQuoted',
    bindKey: 'ttsReadOnlyQuoted',
    condition: enabled,
  },
]

// Bound to the active preset's settings.
export const ttsPresetItems: (SettingItem | SettingMeta)[] = [
  { id: 'tts.preset', labelKey: 'ttsPreset', condition: enabled },
  {
    id: 'tts.provider',
    type: 'select',
    labelKey: 'ttsProvider',
    bindPath: 'provider',
    condition: enabled,
    onChange: (_value, { target }) => {
      const settings = target as TTSSettings
      settings.voice = ''
      settings.voicevox.speaker = ''
    },
    options: {
      selectOptions: [
        { value: 'fishspeech', label: 'Fish Audio' },
        { value: 'elevenlab', label: 'ElevenLabs' },
        { value: 'gptsovits', label: 'GPT-SoVITS' },
        { value: 'VOICEVOX', label: 'VOICEVOX' },
        { value: 'webspeech', label: 'Web Speech' },
      ],
    },
  },
  {
    id: 'tts.fishKey',
    labelKey: 'ttsFishSpeechApiKey',
    helpKey: 'ttsFishSpeechKey',
    condition: when('fishspeech'),
  },
  {
    id: 'tts.fishEngine',
    type: 'select',
    labelKey: 'ttsSynthesisModel',
    bindPath: 'fishAudio.engine',
    condition: fishReady,
    options: {
      selectOptions: [
        { value: 's2.1-pro', label: 'S2.1 Pro' },
        { value: 's2.1-pro-free', label: 'S2.1 Pro Free' },
      ],
    },
  },
  { id: 'tts.fishModel', labelKey: 'ttsVoiceModel', condition: fishReady },
  {
    id: 'tts.fishChunkLength',
    type: 'number',
    labelKey: 'ttsChunkLength',
    bindPath: 'fishAudio.chunkLength',
    condition: fishReady,
    options: wideNumber,
  },
  {
    id: 'tts.fishNormalize',
    type: 'check',
    labelKey: 'ttsNormalize',
    bindPath: 'fishAudio.normalize',
    condition: fishReady,
  },
  {
    id: 'tts.elevenLabsKey',
    labelKey: 'ttsElevenLabsApiKey',
    helpKey: 'ttsElevenLabsKey',
    condition: when('elevenlab'),
  },
  {
    id: 'tts.elevenLabsVoice',
    labelKey: 'Speech',
    condition: when('elevenlab', settings => ttsApiKey(settings, 'elevenlabs')),
  },
  {
    id: 'tts.voicevoxUrl',
    type: 'text',
    labelKey: 'ttsVoicevoxUrl',
    helpKey: 'ttsVoicevoxUrl',
    bindPath: 'voicevoxUrl',
    condition: when('VOICEVOX'),
  },
  { id: 'tts.voicevoxSpeaker', labelKey: 'ttsSpeaker', condition: voicevoxReady },
  { id: 'tts.voicevoxStyle', labelKey: 'ttsStyle', condition: voicevoxReady },
  ...(
    [
      ['speedScale', 'ttsSpeedScale'],
      ['pitchScale', 'ttsPitchScale'],
      ['volumeScale', 'ttsVolumeScale'],
      ['intonationScale', 'ttsIntonationScale'],
    ] as const
  ).map(([key, labelKey]): SettingItem => ({
    id: `tts.voicevox.${key}`,
    type: 'number',
    labelKey,
    bindPath: `voicevox.${key}`,
    condition: voicevoxReady,
    options: wideNumber,
  })),
  {
    id: 'tts.gptSoVitsUrl',
    type: 'text',
    labelKey: 'ttsGptSoVitsServerUrl',
    helpKey: 'ttsGptSoVitsServerUrlDescription',
    bindPath: 'gptSoVits.url',
    condition: gptSoVits,
  },
  {
    id: 'tts.useReferenceAudio',
    type: 'check',
    labelKey: 'ttsUseReferenceAudio',
    bindPath: 'gptSoVits.useReferenceAudio',
    condition: gptSoVits,
  },
  {
    id: 'tts.referenceAudioPath',
    type: 'text',
    labelKey: 'ttsReferenceAudioPath',
    helpKey: 'ttsGptSoVitsReferenceAudioPathDescription',
    bindPath: 'gptSoVits.referenceAudioPath',
    condition: referenceAudio,
  },
  {
    id: 'tts.referenceAudioScript',
    type: 'textarea',
    labelKey: 'ttsReferenceAudioScript',
    bindPath: 'gptSoVits.referenceAudioScript',
    condition: referenceAudio,
  },
  {
    id: 'tts.referenceAudioLanguage',
    type: 'select',
    labelKey: 'ttsReferenceAudioLanguage',
    bindPath: 'gptSoVits.referenceAudioLanguage',
    condition: referenceAudio,
    options: speechLanguages,
  },
  {
    id: 'tts.textLanguage',
    type: 'select',
    labelKey: 'ttsTextLanguage',
    bindPath: 'gptSoVits.textLanguage',
    condition: gptSoVits,
    options: speechLanguages,
  },
  { id: 'tts.textSplitMethod', labelKey: 'ttsTextSplitMethod', condition: gptSoVits },
  {
    id: 'tts.temperature',
    type: 'slider',
    labelKey: 'ttsTemperature',
    bindPath: 'gptSoVits.temperature',
    condition: gptSoVits,
    options: { min: 0, max: 1, step: 0.05, fixed: 2 },
  },
  {
    id: 'tts.speed',
    type: 'slider',
    labelKey: 'ttsSpeed',
    bindPath: 'gptSoVits.speed',
    condition: gptSoVits,
    options: { min: 0.6, max: 1.65, step: 0.05, fixed: 2 },
  },
  {
    id: 'tts.topK',
    type: 'slider',
    labelKey: 'ttsTopK',
    bindPath: 'gptSoVits.topK',
    condition: gptSoVits,
    options: { min: 1, max: 100 },
  },
  {
    id: 'tts.topP',
    type: 'slider',
    labelKey: 'ttsTopP',
    bindPath: 'gptSoVits.topP',
    condition: gptSoVits,
    options: { min: 0, max: 1, step: 0.05, fixed: 2 },
  },
  { id: 'tts.webSpeechVoice', labelKey: 'Speech', condition: when('webspeech') },
]
