import { language } from 'src/lang'
import {
  HYPA_CHAT_COUNT_MAX,
  HYPA_CHAT_COUNT_MIN,
  HYPA_CONCURRENT_REQUEST_MAX,
  HYPA_CONCURRENT_REQUEST_MIN,
} from '../process/memory/hypav3'
import type { Database } from '../storage/database.svelte'
import type { SettingContext, SettingItem, SettingMeta } from './types'

type Items = (SettingItem | SettingMeta)[]

export const hypaPresetSettings = (db: Database) => db.hypaV3Presets?.[db.hypaV3PresetId]?.settings

export function embeddingProvider(model: string) {
  if (model === 'custom') return 'custom'
  return ['voyage4large', 'voyageContext3', 'voyageContext4'].includes(model) ? 'voyage' : 'openai'
}

const active = ({ db, target }: SettingContext) => db.hypaV3 && !!target
const provider =
  (name: ReturnType<typeof embeddingProvider>) =>
  ({ db }: SettingContext) =>
    embeddingProvider(db.hypaModel) === name
const promptPlaceholder = () => language.hypaV3Settings.promptPlaceholder
const ratio = { min: 0, max: 1, step: 0.01, fixed: 2 }
const concurrency = { min: HYPA_CONCURRENT_REQUEST_MIN, max: HYPA_CONCURRENT_REQUEST_MAX }
const chatCount = { min: HYPA_CHAT_COUNT_MIN, max: HYPA_CHAT_COUNT_MAX }

// All but the embedding items bind to the active preset's settings.
export const hypaGeneralItems: Items = [
  {
    id: 'hypa.enabled',
    type: 'check',
    label: () => `${language.HypaMemory} V3`,
    helpKey: 'hypaV3Description',
    getValue: db => db.hypaV3,
    setValue: (db, on: boolean) => {
      db.hypaV3 = on
      db.memoryAlgorithmType = on ? 'hypaMemoryV3' : 'none'
    },
  },
  {
    id: 'hypa.alwaysToggleOn',
    type: 'check',
    labelKey: 'hypaV3Settings.alwaysToggleOnLabel',
    helpKey: 'hypaV3AlwaysToggleOn',
    bindPath: 'alwaysToggleOn',
    condition: active,
  },
  { id: 'hypa.preset', labelKey: 'presets', helpKey: 'hypaV3Preset', condition: ({ db }) => db.hypaV3 },
  {
    id: 'hypa.summarizationPrompt',
    type: 'textarea',
    labelKey: 'summarizationPrompt',
    helpKey: 'summarizationPrompt',
    bindPath: 'summarizationPrompt',
    condition: active,
    options: { placeholder: promptPlaceholder },
  },
  {
    id: 'hypa.reSummarizationPrompt',
    type: 'textarea',
    labelKey: 'reSummarizationPrompt',
    helpKey: 'reSummarizationPrompt',
    bindPath: 'reSummarizationPrompt',
    condition: active,
    options: { placeholder: promptPlaceholder },
  },
]

export const hypaMemoryItems: Items = [
  { id: 'hypa.maxMemoryRatio', labelKey: 'hypaV3Settings.maxMemoryTokensRatioLabel', condition: active },
  {
    id: 'hypa.memoryRatio',
    type: 'slider',
    labelKey: 'hypaV3Settings.memoryTokensRatioLabel',
    helpKey: 'hypaV3MemoryTokensRatio',
    bindPath: 'memoryTokensRatio',
    condition: active,
    options: ratio,
  },
  {
    id: 'hypa.extraSummarizationRatio',
    labelKey: 'hypaV3Settings.extraSummarizationRatioLabel',
    helpKey: 'hypaV3ExtraSummarizationRatio',
    condition: active,
  },
  {
    id: 'hypa.recentMemoryRatio',
    type: 'slider',
    labelKey: 'hypaV3Settings.recentMemoryRatioLabel',
    helpKey: 'hypaV3RecentMemoryRatio',
    bindPath: 'recentMemoryRatio',
    condition: active,
    options: ratio,
  },
  {
    id: 'hypa.similarMemoryRatio',
    labelKey: 'hypaV3Settings.similarMemoryRatioLabel',
    helpKey: 'hypaV3SimilarMemoryRatio',
    condition: active,
  },
  {
    id: 'hypa.randomMemoryRatio',
    labelKey: 'hypaV3Settings.randomMemoryRatioLabel',
    helpKey: 'hypaV3RandomMemoryRatio',
    condition: active,
  },
  {
    id: 'hypa.preserveOrphanedMemory',
    type: 'check',
    labelKey: 'hypaV3Settings.preserveOrphanedMemoryLabel',
    helpKey: 'hypaV3PreserveOrphanedMemory',
    bindPath: 'preserveOrphanedMemory',
    condition: active,
  },
]

export const hypaSummaryItems: Items = [
  {
    id: 'hypa.summarizationMaxConcurrent',
    type: 'slider',
    labelKey: 'hypaV3Settings.summarizationMaxConcurrentLabel',
    helpKey: 'hypaV3SummarizationMaxConcurrent',
    bindPath: 'summarizationMaxConcurrent',
    condition: active,
    options: concurrency,
  },
  {
    id: 'hypa.maxChatsPerSummary',
    type: 'slider',
    labelKey: 'hypaV3Settings.maxChatsPerSummaryLabel',
    helpKey: 'hypaV3MaxChatsPerSummary',
    bindPath: 'maxChatsPerSummary',
    condition: active,
    options: chatCount,
  },
  {
    id: 'hypa.doNotSummarizeUserMessage',
    type: 'check',
    labelKey: 'hypaV3Settings.doNotSummarizeUserMessageLabel',
    helpKey: 'hypaV3DoNotSummarizeUserMessage',
    bindPath: 'doNotSummarizeUserMessage',
    condition: active,
  },
  {
    id: 'hypa.processRegexScript',
    type: 'check',
    labelKey: 'hypaV3Settings.applyRegexScriptWhenRerollingLabel',
    helpKey: 'hypaV3ProcessRegexScript',
    bindPath: 'processRegexScript',
    condition: active,
  },
]

export const hypaSearchItems: Items = [
  {
    id: 'hypa.embeddingMaxConcurrent',
    type: 'slider',
    labelKey: 'hypaV3Settings.embeddingMaxConcurrentLabel',
    helpKey: 'hypaV3EmbeddingMaxConcurrent',
    bindPath: 'embeddingMaxConcurrent',
    condition: active,
    options: concurrency,
  },
  {
    id: 'hypa.queryChatCount',
    type: 'slider',
    labelKey: 'hypaV3Settings.queryChatCountLabel',
    helpKey: 'hypaV3QueryChatCount',
    bindPath: 'queryChatCount',
    condition: active,
    options: chatCount,
  },
  {
    id: 'hypa.summaryChunkSeparator',
    type: 'text',
    labelKey: 'hypaV3Settings.summaryChunkSeparatorLabel',
    helpKey: 'hypaV3SummaryChunkSeparator',
    bindPath: 'summaryChunkSeparator',
    condition: active,
  },
  {
    id: 'hypa.useExperimentalImpl',
    type: 'check',
    labelKey: 'hypaV3Settings.useExperimentalImplLabel',
    helpKey: 'hypaV3UseExperimentalImpl',
    bindPath: 'useExperimentalImpl',
    condition: active,
  },
  {
    id: 'hypa.enableSimilarityCorrection',
    type: 'check',
    labelKey: 'hypaV3Settings.enableSimilarityCorrectionLabel',
    helpKey: 'hypaV3EnableSimilarityCorrection',
    bindPath: 'enableSimilarityCorrection',
    condition: ctx => active(ctx) && !(ctx.target as ReturnType<typeof hypaPresetSettings>).useExperimentalImpl,
  },
]

export const embeddingItems: Items = [
  { id: 'embedding.provider', labelKey: 'hypaV3Settings.embeddingProviderLabel', helpKey: 'embedding' },
  {
    id: 'embedding.model',
    labelKey: 'hypaV3Settings.embeddingModelLabel',
    helpKey: 'hypaV3EmbeddingModel',
    condition: ctx => !provider('custom')(ctx),
  },
  {
    id: 'embedding.openaiKey',
    labelKey: 'hypaV3Settings.openAIAPIKeyLabel',
    helpKey: 'embeddingApiKey',
    condition: provider('openai'),
  },
  {
    id: 'embedding.voyageKey',
    labelKey: 'hypaV3Settings.voyageAPIKeyLabel',
    helpKey: 'embeddingApiKey',
    condition: provider('voyage'),
  },
  {
    id: 'embedding.customUrl',
    type: 'text',
    labelKey: 'hypaV3Settings.urlLabel',
    helpKey: 'embeddingCustomURL',
    bindPath: 'hypaCustomSettings.url',
    condition: provider('custom'),
  },
  {
    id: 'embedding.customModel',
    type: 'text',
    labelKey: 'hypaV3Settings.embeddingModelLabel',
    helpKey: 'hypaV3EmbeddingModel',
    bindPath: 'hypaCustomSettings.model',
    condition: provider('custom'),
  },
  { id: 'embedding.customKey', labelKey: 'apiKey', helpKey: 'embeddingApiKey', condition: provider('custom') },
]
