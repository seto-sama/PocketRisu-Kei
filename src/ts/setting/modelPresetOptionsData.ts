import ModelProviderFilter from 'src/lib/Setting/Pages/Model/ModelProviderFilter.svelte'
import ModelRegistryRefresh from 'src/lib/Setting/Pages/Model/ModelRegistryRefresh.svelte'
import { settingGroup } from './boundSetting'
import type { ModelBindingSet } from '../preset/types'
import type { SettingContext, SettingItem, SettingMeta } from './types'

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
