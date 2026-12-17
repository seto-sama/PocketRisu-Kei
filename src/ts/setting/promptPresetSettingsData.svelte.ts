import { applyHypaPresetIntegration } from '../storage/database.svelte'
import type { SettingItem } from './types'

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
    fallbackLabel: 'Top K',
    helpKey: 'topK',
    bindKey: 'top_k',
    options: { min: 0, max: 100, step: 1, disableable: true, defaultValue: 0 },
    keywords: ['top', 'k', 'sampling'],
  },
  {
    id: 'promptPreset.params.topP',
    type: 'slider',
    fallbackLabel: 'Top P',
    helpKey: 'topP',
    bindKey: 'top_p',
    options: { min: 0, max: 1, step: 0.01, fixed: 2, disableable: true, defaultValue: 1 },
    keywords: ['top', 'p', 'nucleus', 'sampling'],
  },
  {
    id: 'promptPreset.params.minP',
    type: 'slider',
    fallbackLabel: 'Min P',
    helpKey: 'minP',
    bindKey: 'min_p',
    options: { min: 0, max: 1, step: 0.01, fixed: 2, disableable: true, defaultValue: 0 },
    keywords: ['min', 'p', 'sampling'],
  },
  {
    id: 'promptPreset.params.topA',
    type: 'slider',
    fallbackLabel: 'Top A',
    helpKey: 'topA',
    bindKey: 'top_a',
    options: { min: 0, max: 1, step: 0.01, fixed: 2, disableable: true, defaultValue: 0 },
    keywords: ['top', 'a', 'sampling'],
  },
  {
    id: 'promptPreset.params.repetitionPenalty',
    type: 'slider',
    labelKey: 'modelPresetRepetitionPenalty',
    fallbackLabel: 'Repetition penalty',
    helpKey: 'repetitionPenalty',
    bindKey: 'repetition_penalty',
    options: { min: 0, max: 2, step: 0.01, fixed: 2, disableable: true, defaultValue: 1 },
    keywords: ['repetition', 'penalty'],
  },
  {
    id: 'promptPreset.params.frequencyPenalty',
    type: 'slider',
    labelKey: 'frequencyPenalty',
    helpKey: 'frequencyPenalty',
    bindKey: 'frequencyPenalty',
    options: { min: 0, max: 200, multiple: 0.01, fixed: 2, disableable: true, defaultValue: 70 },
    keywords: ['frequency', 'penalty', 'repetition'],
  },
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
  {
    id: 'prompt.systemContentReplacement',
    type: 'text',
    labelKey: 'systemContentReplacement',
    helpKey: 'systemContentReplacement',
    bindKey: 'systemContentReplacement',
  },
  {
    id: 'prompt.systemRoleReplacement',
    type: 'select',
    labelKey: 'systemRoleReplacement',
    helpKey: 'systemRoleReplacement',
    bindKey: 'systemRoleReplacement',
    options: {
      selectOptions: [
        { value: 'user', label: 'User' },
        { value: 'assistant', label: 'Assistant' },
      ],
    },
  },
  {
    id: 'prompt.sendChatAsSystem',
    type: 'check',
    labelKey: 'presetSendPastChatsAsSystem',
    helpKey: 'presetSendPastChatsAsSystem',
    bindPath: 'promptSettings.sendChatAsSystem',
  },
]

export const promptPresetCustomItems: SettingItem[] = [
  {
    id: 'prompt.moduleIntegration',
    type: 'text',
    labelKey: 'moduleIntergration',
    helpKey: 'moduleIntergration',
    bindKey: 'moduleIntergration',
  },
  {
    id: 'prompt.hypaIntegration',
    type: 'text',
    labelKey: 'hypaPresetIntegration',
    helpKey: 'hypaPresetIntegration',
    getValue: db => db.hypaPresetIntegration ?? '',
    setValue: (db, value: string) => {
      db.hypaPresetIntegration = value
      applyHypaPresetIntegration(db)
    },
  },
  {
    id: 'prompt.customToggle',
    type: 'textarea',
    labelKey: 'customPromptTemplateToggle',
    helpKey: 'customPromptTemplateToggle',
    bindKey: 'customPromptTemplateToggle',
  },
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
  {
    id: 'prompt.jsonStrict',
    type: 'check',
    labelKey: 'strictJsonSchema',
    helpKey: 'strictJsonSchema',
    bindKey: 'strictJsonSchema',
    condition: ctx => ctx.db.jsonSchemaEnabled,
  },
  {
    id: 'prompt.jsonSchema',
    type: 'textarea',
    labelKey: 'jsonSchema',
    helpKey: 'jsonSchema',
    bindKey: 'jsonSchema',
    condition: ctx => ctx.db.jsonSchemaEnabled,
  },
  {
    id: 'prompt.extractJson',
    type: 'textarea',
    labelKey: 'extractJson',
    helpKey: 'extractJson',
    bindKey: 'extractJson',
    condition: ctx => ctx.db.jsonSchemaEnabled,
  },
]
