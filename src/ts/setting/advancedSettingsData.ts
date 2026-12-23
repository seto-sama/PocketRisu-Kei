import BanCharacterSetSettings from 'src/lib/Setting/Pages/Advanced/BanCharacterSetSettings.svelte'
import PrivacyGuardToggle from 'src/lib/Setting/Pages/Advanced/PrivacyGuardToggle.svelte'
import { settingGroup } from './boundSetting'
import type { SettingItem } from './types'
import { invalidateDisplay } from '../stores.svelte'
import { loadRapidCBS } from '../parser/cbsParser'
import { isPrivacyGuardActive } from '../platform'
import { language } from 'src/lang'
import {
  DEFAULT_PLUGIN_STORAGE_WARNING_MB,
  getPluginStorageWarningMB,
  setPluginStorageWarningMB,
} from '../plugins/pluginMemorySafety.svelte'
import { GENERATION_COUNT_MAX, GENERATION_COUNT_MIN } from '../process/automaticReroll'
import { OUTPUT_REPETITION_MAX, OUTPUT_REPETITION_MIN } from '../process/request/repetitionDetector'
const setting = settingGroup('adv')
export const advancedLorebookItems: SettingItem[] = [
  setting('number', 'loreBookDepth', { id: 'adv.lbDepth', options: { min: 0, max: 20 } }),
  setting('number', 'loreBookToken', { id: 'adv.lbToken', options: { min: 0 } }),
  setting('check', 'disableGlobalLorebookRecursiveScanning', { id: 'adv.disableLbRecursive' }),
  setting('check', 'localActivationInGlobalLorebook', { id: 'adv.localActivationInCharacterLorebook' }),
  setting('check', 'bulkEnabling', {}),
]

export const advancedRequestItems: SettingItem[] = [
  {
    id: 'adv.genTime',
    type: 'number',
    labelKey: 'genTimes',
    bindKey: 'genTime',
    helpKey: 'genTimes',
    options: { min: GENERATION_COUNT_MIN, max: GENERATION_COUNT_MAX },
  },
  {
    id: 'adv.retries',
    type: 'number',
    labelKey: 'requestretrys',
    bindKey: 'requestRetrys',
    helpKey: 'requestretrys',
    options: { min: 0, max: 20 },
  },
  {
    id: 'adv.outputRepetition',
    type: 'number',
    labelKey: 'outputRepetitionDetection',
    bindKey: 'outputRepetitionLimit',
    helpKey: 'outputRepetitionDetection',
    options: {
      min: OUTPUT_REPETITION_MIN,
      max: OUTPUT_REPETITION_MAX,
      disableable: true,
      defaultValue: 8,
    },
  },
  { id: 'adv.sayNothing', type: 'check', labelKey: 'sayNothing', bindKey: 'useSayNothing', helpKey: 'sayNothing' },
  setting('check', 'automaticCachePoint', { id: 'adv.exp.cachePoint' }),
  setting('check', 'rememberToolUsage', { id: 'adv.toolUsage' }),
  setting('check', 'simplifiedToolUse', { id: 'adv.simpleTool' }),
  {
    type: 'custom',
    id: 'adv.banChar',
    component: BanCharacterSetSettings,
    labelKey: 'banCharacterset',
    helpKey: 'banCharacterset',
    options: { stacked: true },
  },
]

export const advancedDataDisplayItems: SettingItem[] = [
  setting('check', 'requestInfoInsideChat', { id: 'adv.requestInfo' }),
  {
    id: 'adv.promptInfo',
    type: 'check',
    labelKey: 'promptInfoInsideChat',
    bindKey: 'promptInfoInsideChat',
    helpKey: 'promptInfoInsideChatDesc',
  },
  setting('check', 'returnCSSError', { id: 'adv.cssErr', onChange: invalidateDisplay }),
]

export const advancedLaboratoryItems: SettingItem[] = [
  {
    type: 'custom',
    id: 'adv.privacyGuard',
    component: PrivacyGuardToggle,
    labelKey: 'privacyGuardMode',
    helpKey: 'privacyGuardMode',
  },
  {
    id: 'adv.privacyGuardIdleLock',
    type: 'number',
    labelKey: 'privacyGuardIdleLock',
    bindKey: 'privacyGuardIdleLockMinutes',
    helpKey: 'privacyGuardIdleLock',
    options: { min: 1, max: 1440, suffix: () => language.minutesUnit, disableable: true, defaultValue: 10 },
    condition: () => isPrivacyGuardActive,
  },
  {
    id: 'adv.pluginStorageWarning',
    type: 'number',
    labelKey: 'pluginMemoryWarningTitle',
    helpKey: 'pluginStorageWarningThreshold',
    getValue: () => getPluginStorageWarningMB(),
    setValue: (_db, value) => setPluginStorageWarningMB(Number(value)),
    options: { min: 0, suffix: 'MB', disableable: true, defaultValue: DEFAULT_PLUGIN_STORAGE_WARNING_MB },
  },
  setting('check', 'useServerDriveForFileImport', { id: 'adv.serverDriveFileImport' }),
  setting('check', 'assistantEnabled'),
  setting('check', 'useRapidCBS', {
    id: 'adv.rapidCbs',
    keywords: ['cbs', 'parser'],
    onChange: async enabled => {
      if (enabled) await loadRapidCBS()
      invalidateDisplay()
    },
  }),
]
