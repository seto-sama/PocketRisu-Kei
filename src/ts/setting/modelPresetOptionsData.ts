import ModelProviderFilter from 'src/lib/Setting/Pages/Model/ModelProviderFilter.svelte'
import ModelRegistryRefresh from 'src/lib/Setting/Pages/Model/ModelRegistryRefresh.svelte'
import { settingGroup } from './boundSetting'
import type { SettingItem, SettingMeta } from './types'

const setting = settingGroup('modelPreset')

export const modelPresetOtherOptionsItems: SettingItem[] = [
  setting('number', 'modelPresetDefaultMaxContext', { options: { min: 1 } }),
  setting('number', 'modelPresetDefaultMaxResponse', { options: { min: 1 } }),
  setting('check', 'modelPresetPromptPresetFirst'),
  setting('check', 'modelPresetPromptParamsFirst'),
]

export const modelPresetRegistryOptionsItems: SettingItem[] = [
  {
    id: 'modelPreset.registryRefresh',
    type: 'custom',
    component: ModelRegistryRefresh,
    labelKey: 'registryRefresh',
    helpKey: 'registryRefresh',
  },
  {
    id: 'modelPreset.providerFilter',
    type: 'custom',
    component: ModelProviderFilter,
    labelKey: 'modelProviderFilter',
    helpKey: 'modelProviderFilter',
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

// Bound to the default model binding.
export const modelPresetBindingItems: (SettingItem | SettingMeta)[] = [
  { id: 'modelPreset.binding.main', labelKey: 'modelPresetGlobalBinding', helpKey: 'modelPresetGlobalBindingHelp' },
  {
    id: 'modelPreset.binding.sub',
    labelKey: 'modelPresetGlobalSubBinding',
    helpKey: 'modelPresetGlobalSubBindingHelp',
  },
  { id: 'modelPreset.binding.memory', labelKey: 'axModelMemory', helpKey: 'modelPresetGlobalAuxBindingHelp' },
  { id: 'modelPreset.binding.translate', labelKey: 'axModelTranslate', helpKey: 'modelPresetGlobalAuxBindingHelp' },
  { id: 'modelPreset.binding.otherAx', labelKey: 'axModelOther', helpKey: 'modelPresetGlobalAuxBindingHelp' },
  { id: 'modelPreset.binding.overwrite', labelKey: 'modelPresetOverwriteTitle', helpKey: 'modelPresetOverwriteDesc' },
]
