import type { SettingItem } from './types';
import { changeLanguage } from 'src/lang';
import { sleep } from '../util';
import { TRANSLATOR_ENGINE_OPTIONS } from '../translator/types';

export const languageSettingsItems: SettingItem[] = [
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
            await sleep(10);
            changeLanguage(ctx.db.language);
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
                { value: 'zh-TW', label: 'Chinese (Traditional)', condition: (ctx) => ctx.db.translatorType === 'google' },
                { value: 'fa', label: 'Persian (Farsi)', condition: (ctx) => ctx.db.translatorType === 'google' },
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

    {
        id: 'lang.showTranslationLoading',
        type: 'check',
        labelKey: 'showTranslationLoading',
        bindKey: 'showTranslationLoading',
        helpKey: 'showTranslationLoading',
        options: { reverse: true },
        keywords: ['translation', 'streaming', 'loading', 'blur'],
    },

    {
        id: 'lang.showTranslationWithSource',
        type: 'check',
        labelKey: 'showTranslationWithSource',
        bindKey: 'showTranslationWithSource',
        helpKey: 'showTranslationWithSource',
        keywords: ['translation', 'source', 'original', 'bilingual'],
        condition: (ctx) => !!ctx.db.translator
            && ctx.db.translatorType === 'llm'
            && ctx.db.translateBeforeHTMLFormatting,
    },

    {
        id: 'lang.translatorType',
        type: 'select',
        labelKey: 'translatorType',
        bindKey: 'translatorType',
        helpKey: 'translatorType',
        condition: (ctx) => !!ctx.db.translator,
        options: {
            selectOptions: TRANSLATOR_ENGINE_OPTIONS.map(option => ({ ...option })),
        },
    },

    {
        id: 'lang.llmPresets',
        type: 'custom',
        componentId: 'TranslatorPresetSettings',
        condition: (ctx) => !!ctx.db.translator && ctx.db.translatorType === 'llm',
    },

    {
        id: 'lang.googleSourceLang',
        type: 'select',
        labelKey: 'sourceLanguage',
        bindKey: 'translatorInputLanguage',
        helpKey: 'sourceLanguage',
        condition: (ctx) => !!ctx.db.translator && ctx.db.translatorType === 'google',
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

    {
        id: 'lang.autoTranslate',
        type: 'check',
        labelKey: 'autoTranslation',
        bindKey: 'autoTranslate',
        helpKey: 'autoTranslation',
        classes: 'mt-2',
        condition: (ctx) => !!ctx.db.translator,
    },

    {
        id: 'lang.autoTranslateLastOutputOnly',
        type: 'check',
        labelKey: 'autoTranslateLastOutputOnly',
        bindKey: 'autoTranslateLastOutputOnly',
        helpKey: 'autoTranslateLastOutputOnly',
        classes: 'mt-2',
        condition: (ctx) => !!ctx.db.translator && ctx.db.autoTranslate,
    },

    {
        id: 'lang.autoTranslateCachedOnly',
        type: 'check',
        labelKey: 'autoTranslateCachedOnly',
        bindKey: 'autoTranslateCachedOnly',
        helpKey: 'autoTranslateCachedOnly',
        classes: 'mt-2',
        condition: (ctx) => !!ctx.db.translator && ctx.db.translatorType === 'llm' && ctx.db.autoTranslate,
    },

    {
        id: 'lang.bergamotHtml',
        type: 'check',
        labelKey: 'htmlTranslation',
        bindKey: 'htmlTranslation',
        helpKey: 'htmlTranslation',
        classes: 'mt-2',
        condition: (ctx) => !!ctx.db.translator && ctx.db.translatorType === 'bergamot',
    },

    {
        id: 'lang.translateBeforeHTML',
        type: 'check',
        labelKey: 'translateBeforeHTMLFormatting',
        bindKey: 'translateBeforeHTMLFormatting',
        helpKey: 'translateBeforeHTMLFormatting',
        classes: 'mt-2',
        condition: (ctx) => !!ctx.db.translator && ctx.db.translatorType === 'llm',
    },

    {
        id: 'lang.combineTranslation',
        type: 'check',
        labelKey: 'combineTranslation',
        bindKey: 'combineTranslation',
        helpKey: 'combineTranslation',
        classes: 'mt-2',
        condition: (ctx) => !!ctx.db.translator && (
            ctx.db.translatorType === 'google'
            || (ctx.db.translatorType === 'bergamot' && !ctx.db.htmlTranslation)
        ),
    },

    {
        id: 'lang.experimentalGoogleTranslator',
        type: 'check',
        labelKey: 'useExperimentalGoogleTranslator',
        bindKey: 'useExperimentalGoogleTranslator',
        helpKey: 'unrecommendedNewGoogleTrans',
        helpUnrecommended: true,
        classes: 'mt-2',
        condition: (ctx) => !!ctx.db.translator && ctx.db.translatorType === 'google',
    },

];

const languageAndDisplayIds = new Set([
    'lang.uiLanguage',
    'lang.translatorLang',
    'lang.showTranslationLoading',
    'lang.showTranslationWithSource',
]);

const translatorConfigurationIds = new Set([
    'lang.translatorType',
    'lang.llmPresets',
    'lang.googleSourceLang',
]);

export const languageAndDisplaySettingsItems = languageSettingsItems.filter((item) =>
    languageAndDisplayIds.has(item.id)
);

export const translatorConfigurationItems = languageSettingsItems.filter((item) =>
    translatorConfigurationIds.has(item.id)
);

export const translationBehaviorItems = languageSettingsItems.filter((item) =>
    !languageAndDisplayIds.has(item.id) && !translatorConfigurationIds.has(item.id)
);
