import { applyHypaPresetIntegration } from '../storage/database.svelte'
import { settingGroup } from './boundSetting'
import type { Database } from '../storage/database.svelte'
import type { SettingItem, SettingMeta } from './types'

const setting = settingGroup('prompt')

export const activePromptPreset = (db: Database) => db.botPresets?.find(preset => preset.id === db.activePromptPresetId)

export const promptPresetBasicInfoItems: (SettingItem | SettingMeta)[] = [
  { id: 'promptPreset.name', type: 'text', labelKey: 'name', bindPath: 'name', options: { defaultValue: '' } },
  { id: 'promptPreset.icon', labelKey: 'icon' },
]

/** Parameters stored by a prompt preset and optionally applied to a ModelPreset. */
export const promptPresetParameterItems: SettingItem[] = [
  {
    id: 'promptPreset.params.maxContext',
    type: 'slider',
    labelKey: 'maxContextSize',
    helpKey: 'maxContextSize',
    bindKey: 'maxContext',
    options: { min: 1, max: 256000 },
    keywords: ['context', 'size', 'token', 'limit'],
  },
  {
    id: 'promptPreset.params.maxResponse',
    type: 'slider',
    labelKey: 'maxResponseSize',
    helpKey: 'maxResponseSize',
    bindKey: 'maxResponse',
    options: { min: 1, max: 25600 },
    keywords: ['response', 'size', 'output', 'length'],
  },
  {
    id: 'promptPreset.params.temperature',
    type: 'slider',
    labelKey: 'temperature',
    helpKey: 'tempature',
    bindKey: 'temperature',
    options: { min: 0, max: 200, multiple: 0.01, fixed: 2, disableable: true, defaultValue: 100 },
    keywords: ['temperature', 'creativity', 'randomness'],
  },
  {
    id: 'promptPreset.params.topK',
    type: 'slider',
    label: () => 'Top K',
    helpKey: 'topK',
    bindKey: 'top_k',
    options: { min: 0, max: 100, step: 1, disableable: true, defaultValue: 0 },
    keywords: ['top', 'k', 'sampling'],
  },
  {
    id: 'promptPreset.params.topP',
    type: 'slider',
    label: () => 'Top P',
    helpKey: 'topP',
    bindKey: 'top_p',
    options: { min: 0, max: 1, step: 0.01, fixed: 2, disableable: true, defaultValue: 1 },
    keywords: ['top', 'p', 'nucleus', 'sampling'],
  },
  {
    id: 'promptPreset.params.minP',
    type: 'slider',
    label: () => 'Min P',
    helpKey: 'minP',
    bindKey: 'min_p',
    options: { min: 0, max: 1, step: 0.01, fixed: 2, disableable: true, defaultValue: 0 },
    keywords: ['min', 'p', 'sampling'],
  },
  {
    id: 'promptPreset.params.topA',
    type: 'slider',
    label: () => 'Top A',
    helpKey: 'topA',
    bindKey: 'top_a',
    options: { min: 0, max: 1, step: 0.01, fixed: 2, disableable: true, defaultValue: 0 },
    keywords: ['top', 'a', 'sampling'],
  },
  {
    id: 'promptPreset.params.repetitionPenalty',
    type: 'slider',
    labelKey: 'modelPresetRepetitionPenalty',
    label: () => 'Repetition penalty',
    helpKey: 'repetitionPenalty',
    bindKey: 'repetition_penalty',
    options: { min: 0, max: 2, step: 0.01, fixed: 2, disableable: true, defaultValue: 1 },
    keywords: ['repetition', 'penalty'],
  },
  setting('slider', 'frequencyPenalty', {
    options: { min: 0, max: 200, multiple: 0.01, fixed: 2, disableable: true, defaultValue: 70 },
    keywords: ['frequency', 'penalty', 'repetition'],
  }),
  {
    id: 'promptPreset.params.presencePenalty',
    type: 'slider',
    labelKey: 'presensePenalty',
    helpKey: 'presensePenalty',
    bindKey: 'PresensePenalty',
    options: { min: 0, max: 200, multiple: 0.01, fixed: 2, disableable: true, defaultValue: 70 },
    keywords: ['presence', 'penalty'],
  },
]

export const promptPresetProcessingItems: SettingItem[] = [
  setting('text', 'systemContentReplacement'),
  setting('select', 'systemRoleReplacement', {
    options: {
      selectOptions: [
        { value: 'user', label: 'User' },
        { value: 'assistant', label: 'Assistant' },
      ],
    },
  }),
  {
    id: 'prompt.sendChatAsSystem',
    type: 'check',
    labelKey: 'presetSendPastChatsAsSystem',
    helpKey: 'presetSendPastChatsAsSystem',
    bindPath: 'promptSettings.sendChatAsSystem',
  },
]

export const promptPresetCustomItems: SettingItem[] = [
  setting('text', 'moduleIntergration'),
  {
    id: 'prompt.hypaIntegration',
    type: 'text',
    labelKey: 'hypaPresetIntegration',
    helpKey: 'hypaPresetIntegration',
    bindKey: 'hypaPresetIntegration',
    getValue: db => db.hypaPresetIntegration ?? '',
    setValue: (db, value: string) => {
      db.hypaPresetIntegration = value
      applyHypaPresetIntegration(db)
    },
  },
  setting('textarea', 'customPromptTemplateToggle'),
  {
    id: 'prompt.defaultVariables',
    type: 'textarea',
    labelKey: 'defaultVariables',
    helpKey: 'defaultVariables',
    bindKey: 'templateDefaultVariables',
  },
]

export const promptPresetJsonSchemaItems: SettingItem[] = [
  {
    id: 'prompt.jsonEnabled',
    type: 'check',
    labelKey: 'presetEnableJsonSchema',
    helpKey: 'presetEnableJsonSchema',
    bindKey: 'jsonSchemaEnabled',
  },
  setting('check', 'strictJsonSchema', {
    condition: ctx => ctx.db.jsonSchemaEnabled,
  }),
  setting('textarea', 'jsonSchema', {
    condition: ctx => ctx.db.jsonSchemaEnabled,
  }),
  setting('textarea', 'extractJson', {
    condition: ctx => ctx.db.jsonSchemaEnabled,
  }),
]
