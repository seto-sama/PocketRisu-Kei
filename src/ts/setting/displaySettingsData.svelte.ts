import type { SettingContext, SettingItem } from './types'
import { normalizeAnimationDurationMultiplier, updateAnimationDurationMultiplier } from '../gui/animation'
import { updateGuisize } from '../gui/guisize'
import { updateTextThemeAndCSS } from '../gui/colorscheme'
import { DEFAULT_TEXT_BORDER_COLOR, DEFAULT_TEXT_SCREEN_COLOR } from '../gui/textOutline'
import { PRODUCT_BASE_NAME } from '../branding'
import { localFontFamilies } from 'virtual:pocketrisu-local-font-families'
import { supportsCustomChatBackdrop } from '../storage/database.svelte'
import { syncPublicStatsVisibility } from '../publicStats.svelte'
import { invalidateDisplay } from '../stores.svelte'

export const displayThemeGeneralSettingsItems: SettingItem[] = [
    {
        id: 'display.theme',
        type: 'select',
        labelKey: 'theme',
        helpKey: 'theme',
        bindKey: 'theme',
        classes: 'mt-4',
        options: {
            selectOptions: [
                { value: '', label: `${PRODUCT_BASE_NAME} Standard` },
                { value: 'standardRisu', label: 'Standard Risu' },
                { value: 'waifu', label: 'Waifulike' },
                { value: 'mobilechat', label: 'Mobile Chat' },
                { value: 'customHTML', label: 'Custom HTML' },
            ],
        },
        keywords: ['theme', 'gui', 'layout'],
    },
    {
        id: 'display.guiHTML',
        type: 'textarea',
        labelKey: 'chatHTML',
        helpKey: 'chatHTML',
        bindKey: 'guiHTML',
        condition: ctx => ctx.db.theme === 'customHTML',
        keywords: ['custom', 'html', 'chat'],
    },
    {
        id: 'display.standardChatWidth',
        type: 'select',
        labelKey: 'standardChatWidth',
        helpKey: 'standardChatWidth',
        bindKey: 'standardChatWidth',
        condition: ctx => ctx.db.theme === '',
        options: {
            selectOptions: [
                { value: 'standard', labelKey: 'chatWidthStandard' },
                { value: 'wide', labelKey: 'chatWidthWide' },
                { value: 'full', labelKey: 'chatWidthFull' },
            ],
        },
        keywords: ['chat', 'width', 'pocketrisu', 'standard'],
    },
    {
        id: 'display.waifuWidth',
        type: 'slider',
        labelKey: 'waifuWidth',
        helpKey: 'waifuWidth',
        bindKey: 'waifuWidth',
        condition: ctx => ctx.db.theme === 'waifu',
        options: {
            min: 50,
            max: 200,
            customText: value => `${value}%`,
        },
        keywords: ['waifu', 'width'],
    },
    {
        id: 'display.customBackground',
        type: 'custom',
        componentId: 'CustomBackgroundToggle',
        condition: ctx => supportsCustomChatBackdrop(ctx.db.theme),
        keywords: ['custom', 'background'],
    },
    {
        id: 'display.textScreenColor',
        type: 'custom',
        componentId: 'NullableTextColorToggle',
        componentProps: {
            field: 'textScreenColor',
            labelKey: 'textBackgrounds',
            defaultColor: DEFAULT_TEXT_SCREEN_COLOR,
            helpKey: 'textScreenColor',
            alwaysEnabled: true,
        },
        condition: ctx => supportsCustomChatBackdrop(ctx.db.theme),
        keywords: ['text', 'background', 'color'],
    },
    {
        id: 'display.customCSS',
        type: 'textarea',
        labelKey: 'customCSS',
        helpKey: 'customCSS',
        bindKey: 'customCSS',
        onChange: () => updateTextThemeAndCSS(),
        keywords: ['custom', 'css'],
    },
    {
        id: 'display.globalCustomCSS',
        type: 'textarea',
        labelKey: 'globalCustomCSS',
        helpKey: 'globalCustomCSS',
        bindKey: 'globalCustomCSS',
        onChange: () => updateTextThemeAndCSS(),
        keywords: ['global', 'custom', 'css'],
    },
    {
        id: 'display.font',
        type: 'select',
        labelKey: 'font',
        helpKey: 'font',
        bindKey: 'font',
        onChange: () => updateTextThemeAndCSS(),
        options: {
            selectOptions: [
                { value: 'default', label: 'Default' },
                { value: 'timesnewroman', label: 'Times New Roman' },
                { value: 'custom', label: 'Custom' },
            ],
        },
        keywords: ['font', 'typeface'],
    },
    {
        id: 'display.customFont',
        type: 'text',
        labelKey: 'customFont',
        helpKey: 'customFont',
        bindKey: 'customFont',
        condition: ctx => ctx.db.font === 'custom',
        onChange: () => updateTextThemeAndCSS(),
        options: {
            suggestions: localFontFamilies.map(({ family }) => family),
        },
        keywords: ['font', 'custom'],
    },
]

export const displayThemePaletteSettingsItems: SettingItem[] = [
    {
        id: 'display.colorScheme',
        type: 'custom',
        componentId: 'ColorSchemeSelect',
        keywords: ['color', 'scheme', 'theme'],
    },
    {
        id: 'display.customColorScheme',
        type: 'custom',
        componentId: 'CustomColorSchemeEditor',
        keywords: ['custom', 'color', 'scheme'],
    },
]

export const displayThemeTextPaletteSettingsItems: SettingItem[] = [
    {
        id: 'display.textTheme',
        type: 'custom',
        componentId: 'TextThemeSelect',
        labelKey: 'textColor',
        helpKey: 'textColor',
        keywords: ['text', 'color', 'theme'],
    },
    {
        id: 'display.customTextTheme',
        type: 'custom',
        componentId: 'CustomTextThemeEditor',
        keywords: ['custom', 'text', 'color', 'theme'],
    },
]

export const displaySizeSettingsItems: SettingItem[] = [
    {
        id: 'display.zoomsize',
        type: 'slider',
        labelKey: 'UISize',
        helpKey: 'UISize',
        bindKey: 'zoomsize',
        classes: 'mt-4',
        options: { min: 50, max: 200 },
        keywords: ['ui', 'size', 'zoom'],
    },
    {
        id: 'display.lineHeight',
        type: 'slider',
        labelKey: 'lineHeight',
        helpKey: 'lineHeight',
        bindKey: 'lineHeight',
        options: { min: 0.5, max: 3, step: 0.05, fixed: 2 },
        keywords: ['line', 'height', 'spacing'],
    },
    {
        id: 'display.iconsize',
        type: 'slider',
        labelKey: 'iconSize',
        helpKey: 'iconSize',
        bindKey: 'iconsize',
        options: { min: 50, max: 200 },
        keywords: ['icon', 'size'],
    },
    {
        id: 'display.textAreaSize',
        type: 'slider',
        labelKey: 'textAreaSize',
        helpKey: 'textAreaSize',
        bindKey: 'textAreaSize',
        options: {
            min: -5,
            max: 5,
            customText: value => '×' + (1 + value * 0.1).toFixed(1),
        },
        keywords: ['textarea', 'input', 'size'],
    },
    {
        id: 'display.textAreaTextSize',
        type: 'select',
        labelKey: 'textAreaTextSize',
        helpKey: 'textAreaTextSize',
        getValue: db => String(db.textAreaTextSize),
        setValue: (db, v) => {
            db.textAreaTextSize = Number(v)
        },
        options: {
            selectOptions: [
                { value: '0', label: '×1.0' },
                { value: '1', label: '×1.25' },
                { value: '2', label: '×1.5' },
                { value: '3', label: '×1.75' },
            ],
        },
        keywords: ['textarea', 'text', 'size'],
    },
    {
        id: 'display.sideBarSize',
        type: 'select',
        labelKey: 'sideBarSize',
        helpKey: 'sideBarSize',
        getValue: db => String(db.sideBarSize),
        setValue: (db, v) => {
            db.sideBarSize = Number(v)
        },
        onChange: () => updateGuisize(),
        options: {
            selectOptions: [
                { value: '0', label: '×1.0' },
                { value: '1', label: '×1.25' },
                { value: '2', label: '×1.5' },
                { value: '3', label: '×1.75' },
            ],
        },
        keywords: ['sidebar', 'size'],
    },
    {
        id: 'display.assetWidth',
        type: 'slider',
        labelKey: 'assetWidth',
        helpKey: 'assetWidth',
        bindKey: 'assetWidth',
        onChange: invalidateDisplay,
        options: {
            min: -1,
            max: 40,
            step: 1,
            customText: value => (value === -1 ? 'Unlimited' : value === 0 ? 'Hidden' : `${value} rem`),
        },
        keywords: ['asset', 'width'],
    },
    {
        id: 'display.animationDurationMultiplier',
        type: 'slider',
        labelKey: 'animationDurationMultiplier',
        helpKey: 'animationDurationMultiplier',
        bindKey: 'animationDurationMultiplier',
        setValue: (db, value) => {
            db.animationDurationMultiplier = normalizeAnimationDurationMultiplier(value)
        },
        onChange: () => updateAnimationDurationMultiplier(),
        options: { min: 0, max: 2, step: 0.05, fixed: 2, defaultValue: 1 },
        keywords: ['animation', 'speed'],
    },
    {
        id: 'display.settingsCloseButtonSize',
        type: 'slider',
        labelKey: 'settingsCloseButtonSize',
        helpKey: 'settingsCloseButtonSize',
        bindKey: 'settingsCloseButtonSize',
        options: { min: 16, max: 48, step: 1 },
        keywords: ['settings', 'close', 'button', 'size'],
    },
]

export const displayOtherHomeItems: SettingItem[] = [
    {
        id: 'display.showSavingIcon',
        type: 'check',
        labelKey: 'showSavingIcon',
        helpKey: 'showSavingIcon',
        bindKey: 'showSavingIcon',
        keywords: ['saving', 'icon'],
    },
    {
        id: 'display.showRequestStatus',
        type: 'check',
        labelKey: 'showRequestStatus',
        helpKey: 'showRequestStatus',
        bindKey: 'showRequestStatus',
        keywords: ['request', 'status', 'toast', 'token', 'thinking'],
    },
    {
        id: 'display.hideRecentChats',
        type: 'check',
        labelKey: 'hideRecentChats',
        helpKey: 'hideRecentChats',
        bindKey: 'hideRecentChats',
        keywords: ['recent', 'chats', 'conversation', 'list', 'hide'],
    },
    {
        id: 'display.hideRealm',
        type: 'check',
        labelKey: 'hideRealm',
        helpKey: 'hideRealm',
        bindKey: 'hideRealm',
        keywords: ['realm', 'hide'],
    },
    {
        id: 'display.hidePublicStats',
        type: 'check',
        labelKey: 'hidePublicStats',
        helpKey: 'hidePublicStats',
        bindKey: 'hidePublicStats',
        options: { reverse: true },
        onChange: hidden => {
            void syncPublicStatsVisibility(!!hidden)
        },
        keywords: ['statistics', 'stats', 'privacy', 'network', 'send', 'openrouter'],
    },
]

const showChatImageSettings = (ctx: SettingContext) => !ctx.db.hideAllImages

export const displayOtherChatItems: SettingItem[] = [
    {
        id: 'display.textBorder',
        type: 'custom',
        componentId: 'NullableTextColorToggle',
        componentProps: {
            field: 'textBorderColor',
            toggleField: 'textBorder',
            labelKey: 'textBorder',
            defaultColor: DEFAULT_TEXT_BORDER_COLOR,
            helpKey: 'textBorder',
        },
        keywords: ['text', 'outline', 'shadow', 'color'],
    },
    {
        id: 'display.hideAllImages',
        type: 'check',
        labelKey: 'hideAllImages',
        helpKey: 'hideAllImagesDesc',
        bindKey: 'hideAllImages',
        onChange: invalidateDisplay,
        keywords: ['images', 'hide'],
    },
    {
        id: 'display.useAdditionalAssetsPreview',
        type: 'check',
        labelKey: 'useAdditionalAssetsPreview',
        helpKey: 'useAdditionalAssetsPreview',
        bindKey: 'useAdditionalAssetsPreview',
        condition: showChatImageSettings,
        keywords: ['additional', 'assets', 'preview'],
    },
    {
        id: 'display.preloadChatImages',
        type: 'check',
        labelKey: 'preloadChatImages',
        helpKey: 'preloadChatImagesDesc',
        bindKey: 'preloadChatImages',
        condition: showChatImageSettings,
        keywords: ['images', 'preload', 'assets', 'inlays'],
    },
    {
        id: 'display.assetMaxDifference',
        type: 'slider',
        labelKey: 'assetMaxDifference',
        helpKey: 'assetMaxDifference',
        getValue: db => (db.assetMaxDifference <= 0 ? -1000 : Math.min(db.assetMaxDifference, 8)),
        setValue: (db, value: number) => {
            db.assetMaxDifference = value === -1000 ? 0 : Math.min(Math.max(value, 1), 8)
        },
        onChange: invalidateDisplay,
        options: { min: 1, max: 8, step: 1, disableable: true, defaultValue: 4 },
        condition: showChatImageSettings,
        keywords: ['asset', 'difference', 'matching'],
    },
]

export const displayOtherQuoteItems: SettingItem[] = [
    {
        id: 'display.unformatQuotes',
        type: 'check',
        labelKey: 'unformatQuotes',
        helpKey: 'unformatQuotes',
        bindKey: 'unformatQuotes',
        onChange: invalidateDisplay,
        options: { reverse: true },
        keywords: ['quotes', 'formatting', 'enable'],
    },
    {
        id: 'display.blockquoteStyling',
        type: 'check',
        labelKey: 'blockquoteStyling',
        helpKey: 'blockquoteStyling',
        bindKey: 'blockquoteStyling',
        onChange: invalidateDisplay,
        keywords: ['blockquote', 'quote'],
    },
    {
        id: 'display.cornerBracketStyling',
        type: 'check',
        labelKey: 'cornerBracketStyling',
        helpKey: 'cornerBracketStyling',
        bindKey: 'cornerBracketStyling',
        onChange: invalidateDisplay,
        keywords: ['corner', 'bracket', 'quote'],
    },
    {
        id: 'display.customQuotes',
        type: 'check',
        labelKey: 'customQuotes',
        helpKey: 'customQuotes',
        bindKey: 'customQuotes',
        onChange: invalidateDisplay,
        keywords: ['custom', 'quotes'],
    },
    {
        id: 'display.leadingDoubleQuote',
        type: 'text',
        labelKey: 'leadingDoubleQuote',
        helpKey: 'customQuotesDoubleLeading',
        condition: ctx => ctx.db.customQuotes,
        getValue: db => db.customQuotesData?.[0] ?? '',
        setValue: (db, value: string) => {
            db.customQuotesData ??= ['"', '"', "'", "'"]
            db.customQuotesData[0] = value
        },
        onChange: invalidateDisplay,
        classes: 'mt-4',
        keywords: ['quote', 'double', 'leading'],
    },
    {
        id: 'display.trailingDoubleQuote',
        type: 'text',
        labelKey: 'trailingDoubleQuote',
        helpKey: 'customQuotesDoubleTrailing',
        condition: ctx => ctx.db.customQuotes,
        getValue: db => db.customQuotesData?.[1] ?? '',
        setValue: (db, value: string) => {
            db.customQuotesData ??= ['"', '"', "'", "'"]
            db.customQuotesData[1] = value
        },
        onChange: invalidateDisplay,
        keywords: ['quote', 'double', 'trailing'],
    },
    {
        id: 'display.leadingSingleQuote',
        type: 'text',
        labelKey: 'leadingSingleQuote',
        helpKey: 'customQuotesSingleLeading',
        condition: ctx => ctx.db.customQuotes,
        getValue: db => db.customQuotesData?.[2] ?? '',
        setValue: (db, value: string) => {
            db.customQuotesData ??= ['"', '"', "'", "'"]
            db.customQuotesData[2] = value
        },
        onChange: invalidateDisplay,
        keywords: ['quote', 'single', 'leading'],
    },
    {
        id: 'display.trailingSingleQuote',
        type: 'text',
        labelKey: 'trailingSingleQuote',
        helpKey: 'customQuotesSingleTrailing',
        condition: ctx => ctx.db.customQuotes,
        getValue: db => db.customQuotesData?.[3] ?? '',
        setValue: (db, value: string) => {
            db.customQuotesData ??= ['"', '"', "'", "'"]
            db.customQuotesData[3] = value
        },
        onChange: invalidateDisplay,
        keywords: ['quote', 'single', 'trailing'],
    },
]
