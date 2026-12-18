import TranslatorPresetSettings from 'src/lib/Setting/Pages/Language/TranslatorPresetSettings.svelte'
import { settingGroup } from './boundSetting'
import type { SettingItem } from './types'
import { changeLanguage } from 'src/lang'
import { sleep } from '../util'
import { defaultTranslatorPrompt, syncCurrentTranslatorPresetToLegacyFields } from '../translator/presets'
import { TRANSLATOR_ENGINE_OPTIONS } from '../translator/types'

const setting = settingGroup('lang')
export const languageAndDisplaySettingsItems: SettingItem[] = [
  {
    id: 'lang.uiLanguage',
    type: 'select',
    labelKey: 'UiLanguage',
    bindKey: 'language',
    helpKey: 'UiLanguage',
    options: {
      selectOptions: [
        { value: 'de', label: 'Deutsch' },
        { value: 'en', label: 'English' },
        { value: 'ko', label: '한국어' },
        { value: 'cn', label: '中文' },
        { value: 'zh-Hant', label: '中文(繁體)' },
        { value: 'vi', label: 'Tiếng Việt' },
      ],
    },
    onChange: async (_val, ctx) => {
      await sleep(10)
      changeLanguage(ctx.db.language)
    },
  },
  {
    id: 'lang.translatorLang',
    type: 'select',
    labelKey: 'translatorLanguage',
    bindKey: 'translator',
    helpKey: 'translatorLanguage',
    options: {
      selectOptions: [
        { value: '', labelKey: 'disabled' },
        { value: 'ko', label: 'Korean' },
        { value: 'ru', label: 'Russian' },
        { value: 'zh', label: 'Chinese' },
        {
          value: 'zh-TW',
          label: 'Chinese (Traditional)',
          condition: ctx => ctx.db.translatorType === 'google',
        },
        { value: 'fa', label: 'Persian (Farsi)', condition: ctx => ctx.db.translatorType === 'google' },
        { value: 'ja', label: 'Japanese' },
        { value: 'fr', label: 'French' },
        { value: 'es', label: 'Spanish' },
        { value: 'pt', label: 'Portuguese' },
        { value: 'de', label: 'German' },
        { value: 'id', label: 'Indonesian' },
        { value: 'ms', label: 'Malaysian' },
        { value: 'uk', label: 'Ukranian' },
      ],
    },
  },
  setting('check', 'showTranslationLoading', {
    options: { reverse: true },
    keywords: ['translation', 'streaming', 'loading', 'blur'],
  }),
  setting('check', 'showTranslationWithSource', {
    keywords: ['translation', 'source', 'original', 'bilingual'],
    condition: ctx => !!ctx.db.translator && ctx.db.translatorType === 'llm' && ctx.db.translateBeforeHTMLFormatting,
  }),
]

export const translatorConfigurationItems: SettingItem[] = [
  setting('select', 'translatorType', {
    condition: ctx => !!ctx.db.translator,
    options: {
      selectOptions: TRANSLATOR_ENGINE_OPTIONS.map(option => ({ ...option })),
    },
  }),
  {
    id: 'lang.llmPresets',
    type: 'custom',
    component: TranslatorPresetSettings,
    labelKey: 'presets',
    helpKey: 'translatorPreset',
    condition: ctx => !!ctx.db.translator && ctx.db.translatorType === 'llm',
  },
  {
    id: 'lang.llmPrompt',
    type: 'textarea',
    labelKey: 'translatorPrompt',
    helpKey: 'translatorPrompt',
    getValue: db => db.translatorPresets[db.translatorPresetId].prompt,
    setValue: (db, prompt: string) => {
      db.translatorPresets[db.translatorPresetId].prompt = prompt
      syncCurrentTranslatorPresetToLegacyFields(db)
    },
    condition: ({ db }) =>
      !!db.translator && db.translatorType === 'llm' && !!db.translatorPresets?.[db.translatorPresetId],
    options: { placeholder: defaultTranslatorPrompt },
  },
  {
    id: 'lang.googleSourceLang',
    type: 'select',
    labelKey: 'sourceLanguage',
    bindKey: 'translatorInputLanguage',
    helpKey: 'sourceLanguage',
    condition: ctx => !!ctx.db.translator && ctx.db.translatorType === 'google',
    options: {
      selectOptions: [
        { value: 'auto', label: 'Auto' },
        { value: 'en', label: 'English' },
        { value: 'zh', label: 'Chinese' },
        { value: 'ja', label: 'Japanese' },
        { value: 'ko', label: 'Korean' },
        { value: 'fr', label: 'French' },
        { value: 'es', label: 'Spanish' },
        { value: 'de', label: 'German' },
        { value: 'ru', label: 'Russian' },
      ],
    },
  },
]

export const translationBehaviorItems: SettingItem[] = [
  {
    id: 'lang.autoTranslate',
    type: 'check',
    labelKey: 'autoTranslation',
    bindKey: 'autoTranslate',
    helpKey: 'autoTranslation',
    condition: ctx => !!ctx.db.translator,
  },
  setting('check', 'autoTranslateLastOutputOnly', {
    condition: ctx => !!ctx.db.translator && ctx.db.autoTranslate,
  }),
  setting('check', 'autoTranslateCachedOnly', {
    condition: ctx => !!ctx.db.translator && ctx.db.translatorType === 'llm' && ctx.db.autoTranslate,
  }),
  setting('check', 'htmlTranslation', {
    id: 'lang.bergamotHtml',
    condition: ctx => !!ctx.db.translator && ctx.db.translatorType === 'bergamot',
  }),
  setting('check', 'translateBeforeHTMLFormatting', {
    id: 'lang.translateBeforeHTML',
    condition: ctx => !!ctx.db.translator && ctx.db.translatorType === 'llm',
  }),
  setting('check', 'combineTranslation', {
    condition: ctx =>
      !!ctx.db.translator &&
      (ctx.db.translatorType === 'google' || (ctx.db.translatorType === 'bergamot' && !ctx.db.htmlTranslation)),
  }),
  {
    id: 'lang.experimentalGoogleTranslator',
    type: 'check',
    labelKey: 'useExperimentalGoogleTranslator',
    bindKey: 'useExperimentalGoogleTranslator',
    helpKey: 'unrecommendedNewGoogleTrans',
    condition: ctx => !!ctx.db.translator && ctx.db.translatorType === 'google',
  },
]
