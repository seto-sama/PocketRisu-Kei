import { createEntityId } from 'src/ts/id'
import { pickFields } from '../../util/pickFields'
import type { PresetTagFields } from '../../preset/tags'

export const HYPA_CONCURRENT_REQUEST_MIN = 1
export const HYPA_CONCURRENT_REQUEST_MAX = 12
export const HYPA_CHAT_COUNT_MIN = 1
export const HYPA_CHAT_COUNT_MAX = 12

export interface HypaV3Preset extends PresetTagFields {
  id: string
  name: string
  settings: HypaV3Settings
}
export interface HypaV3Settings {
  summarizationPrompt: string
  reSummarizationPrompt: string
  memoryTokensRatio: number
  extraSummarizationRatio: number
  maxChatsPerSummary: number
  recentMemoryRatio: number
  similarMemoryRatio: number
  enableSimilarityCorrection: boolean
  preserveOrphanedMemory: boolean
  preserveOnlyEarlierMemory: boolean
  processRegexScript: boolean
  doNotSummarizeUserMessage: boolean
  summaryChunkSeparator: string
  useExperimentalImpl: boolean
  summarizationMaxConcurrent: number
  embeddingMaxConcurrent: number
  alwaysToggleOn: boolean
  queryChatCount: number
}

const defaultSettings: HypaV3Settings = {
  summarizationPrompt: '',
  reSummarizationPrompt: '',
  memoryTokensRatio: 0.2,
  extraSummarizationRatio: 0,
  maxChatsPerSummary: 6,
  recentMemoryRatio: 0.4,
  similarMemoryRatio: 0.4,
  enableSimilarityCorrection: false,
  preserveOrphanedMemory: false,
  preserveOnlyEarlierMemory: false,
  processRegexScript: false,
  doNotSummarizeUserMessage: false,
  summaryChunkSeparator: '\\n\\n',
  useExperimentalImpl: false,
  summarizationMaxConcurrent: 1,
  embeddingMaxConcurrent: 1,
  alwaysToggleOn: false,
  queryChatCount: 3,
}

const settingKeys = Object.keys(defaultSettings)

export function createHypaV3Preset(name = 'New Preset', existingSettings?: unknown): HypaV3Preset {
  const settings = pickFields<HypaV3Settings>(existingSettings, settingKeys)
  return { id: createEntityId(), name, settings: normalizeHypaV3Settings(settings) }
}

// Repair known settings in place so other clients' fields survive a database round trip.
export function normalizeHypaV3Settings(settings: Partial<HypaV3Settings>): HypaV3Settings {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return { ...defaultSettings }
  for (const key of settingKeys) {
    if (typeof settings[key] !== typeof defaultSettings[key]) settings[key] = defaultSettings[key]
  }
  return settings as HypaV3Settings
}
