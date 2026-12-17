import type { ModelBindingSet } from '../preset/types'
import type { SettingContext, SettingItem, SettingMeta } from './types'

export const modelPresetOtherOptionsItems: SettingItem[] = [
  {
    id: 'modelPreset.defaultMaxContext',
    type: 'number',
    labelKey: 'modelPresetDefaultMaxContext',
    helpKey: 'modelPresetDefaultMaxContext',
    bindKey: 'modelPresetDefaultMaxContext',
    options: { min: 1 },
  },
  {
    id: 'modelPreset.defaultMaxResponse',
    type: 'number',
    labelKey: 'modelPresetDefaultMaxResponse',
    helpKey: 'modelPresetDefaultMaxResponse',
    bindKey: 'modelPresetDefaultMaxResponse',
    options: { min: 1 },
  },
  {
    id: 'modelPreset.promptPresetFirst',
    type: 'check',
    labelKey: 'modelPresetPromptPresetFirst',
    helpKey: 'modelPresetPromptPresetFirst',
    bindKey: 'modelPresetPromptPresetFirst',
  },
  {
    id: 'modelPreset.promptParamsFirst',
    type: 'check',
    labelKey: 'modelPresetPromptParamsFirst',
    helpKey: 'modelPresetPromptParamsFirst',
    bindKey: 'modelPresetPromptParamsFirst',
  },
]

export const modelPresetRegistryOptionsItems: SettingItem[] = [
  {
    id: 'modelPreset.registryRefresh',
    type: 'custom',
    componentId: 'ModelRegistryRefresh',
    labelKey: 'registryRefresh',
  },
  {
    id: 'modelPreset.providerFilter',
    type: 'custom',
    componentId: 'ModelProviderFilter',
    labelKey: 'modelProviderFilter',
  },
  {
    id: 'modelPreset.visibilityLevel',
    type: 'select',
    labelKey: 'profileVisibilityLevel',
    helpKey: 'profileVisibilityLevel',
    bindKey: 'modelProfileVisibilityLevel',
    options: {
      // First option is the reset fallback; keep it aligned with dbDefaults.
      selectOptions: [
        { value: 'hideDeprecated', labelKey: 'profileVisibilityHideDeprecated' },
        { value: 'all', labelKey: 'profileVisibilityAll' },
      ],
    },
  },
]

const separateAux = ({ target }: SettingContext) => !!(target as Partial<ModelBindingSet> | undefined)?.separateAux

// Bound to the default model binding.
export const modelPresetBindingItems: (SettingItem | SettingMeta)[] = [
  { id: 'modelPreset.binding.main', labelKey: 'modelPresetGlobalBinding', helpKey: 'modelPresetGlobalBindingHelp' },
  {
    id: 'modelPreset.binding.sub',
    labelKey: 'modelPresetGlobalSubBinding',
    helpKey: 'modelPresetGlobalSubBindingHelp',
  },
  {
    id: 'modelPreset.binding.separateAux',
    type: 'check',
    labelKey: 'seperateModelsForAxModels',
    helpKey: 'modelPresetGlobalAuxBindingHelp',
    bindPath: 'separateAux',
  },
  { id: 'modelPreset.binding.memory', labelKey: 'axModelMemory', condition: separateAux },
  { id: 'modelPreset.binding.translate', labelKey: 'axModelTranslate', condition: separateAux },
  { id: 'modelPreset.binding.otherAx', labelKey: 'axModelOther', condition: separateAux },
  { id: 'modelPreset.binding.overwrite', labelKey: 'modelPresetOverwriteTitle', helpKey: 'modelPresetOverwriteDesc' },
]
