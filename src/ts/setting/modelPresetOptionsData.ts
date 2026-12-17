import type { SettingItem } from './types'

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

// Bound to the default model binding rather than the database root.
export const modelPresetBindingItems: SettingItem[] = [
  {
    id: 'modelPreset.defaultBinding.separateAux',
    type: 'check',
    labelKey: 'seperateModelsForAxModels',
    helpKey: 'modelPresetGlobalAuxBindingHelp',
    bindPath: 'separateAux',
  },
]
