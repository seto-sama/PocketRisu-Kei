import { settingGroup } from './boundSetting'
import type { SettingContext, SettingItem, SettingMeta } from './types'
import { normalizeAnimationDurationMultiplier, updateAnimationDurationMultiplier } from '../gui/animation'
import { updateGuisize } from '../gui/guisize'
import { updateTextThemeAndCSS } from '../gui/colorscheme'
import { DEFAULT_TEXT_BORDER_COLOR, DEFAULT_TEXT_SCREEN_COLOR } from '../gui/textOutline'
import { PRODUCT_BASE_NAME } from '../branding'
import { localFontFamilies } from 'virtual:pocketrisu-local-font-families'
import { supportsCustomChatBackdrop } from '../storage/database.svelte'
import { syncPublicStatsVisibility } from '../publicStats.svelte'
import { invalidateDisplay } from '../stores.svelte'

const setting = settingGroup('display')
export const displayThemeGeneralSettingsItems: SettingItem[] = [
  setting('select', 'theme', {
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
  }),
  {
    id: 'display.guiHTML',
    type: 'textarea',
    labelKey: 'chatHTML',
    helpKey: 'chatHTML',
    bindKey: 'guiHTML',
    condition: ctx => ctx.db.theme === 'customHTML',
    keywords: ['custom', 'html', 'chat'],
  },
  setting('select', 'standardChatWidth', {
    condition: ctx => ctx.db.theme === '',
    options: {
      selectOptions: [
        { value: 'standard', labelKey: 'chatWidthStandard' },
        { value: 'wide', labelKey: 'chatWidthWide' },
        { value: 'full', labelKey: 'chatWidthFull' },
      ],
    },
    keywords: ['chat', 'width', 'pocketrisu', 'standard'],
  }),
  setting('slider', 'waifuWidth', {
    condition: ctx => ctx.db.theme === 'waifu',
    options: {
      min: 50,
      max: 200,
      customText: value => `${value}%`,
    },
    keywords: ['waifu', 'width'],
  }),
  {
    id: 'display.customBackground',
    type: 'custom',
    componentId: 'CustomBackgroundToggle',
    labelKey: 'useCustomBackground',
    helpKey: 'customBackground',
    condition: ctx => supportsCustomChatBackdrop(ctx.db.theme),
    keywords: ['custom', 'background'],
  },
  {
    id: 'display.textScreenColor',
    type: 'custom',
    labelKey: 'textBackgrounds',
    helpKey: 'textScreenColor',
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
  setting('textarea', 'customCSS', { onChange: () => updateTextThemeAndCSS(), keywords: ['custom', 'css'] }),
  setting('textarea', 'globalCustomCSS', {
    onChange: () => updateTextThemeAndCSS(),
    keywords: ['global', 'custom', 'css'],
  }),
  setting('select', 'font', {
    onChange: () => updateTextThemeAndCSS(),
    options: {
      selectOptions: [
        { value: 'default', label: 'Default' },
        { value: 'timesnewroman', label: 'Times New Roman' },
        { value: 'custom', label: 'Custom' },
      ],
    },
    keywords: ['font', 'typeface'],
  }),
  setting('text', 'customFont', {
    condition: ctx => ctx.db.font === 'custom',
    onChange: () => updateTextThemeAndCSS(),
    options: {
      suggestions: localFontFamilies.map(({ family }) => family),
    },
    keywords: ['font', 'custom'],
  }),
]

export const displayThemePaletteSettingsItems: SettingItem[] = [
  {
    id: 'display.colorScheme',
    type: 'custom',
    componentId: 'ColorSchemeSelect',
    labelKey: 'colorScheme',
    helpKey: 'colorScheme',
    keywords: ['color', 'scheme', 'theme'],
  },
  {
    id: 'display.customColorScheme',
    type: 'custom',
    componentId: 'CustomColorSchemeEditor',
    labelKey: 'darkMode',
    helpKey: 'darkMode',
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
    labelKey: 'normalText',
    keywords: ['custom', 'text', 'color', 'theme', 'bold', 'italic', 'quote'],
  },
]

export const displaySizeSettingsItems: SettingItem[] = [
  {
    id: 'display.zoomsize',
    type: 'slider',
    labelKey: 'UISize',
    helpKey: 'UISize',
    bindKey: 'zoomsize',
    options: { min: 50, max: 200 },
    keywords: ['ui', 'size', 'zoom'],
  },
  setting('slider', 'lineHeight', {
    options: { min: 0.5, max: 3, step: 0.05, fixed: 2 },
    keywords: ['line', 'height', 'spacing'],
  }),
  {
    id: 'display.iconsize',
    type: 'slider',
    labelKey: 'iconSize',
    helpKey: 'iconSize',
    bindKey: 'iconsize',
    options: { min: 50, max: 200 },
    keywords: ['icon', 'size'],
  },
  setting('slider', 'textAreaSize', {
    options: { min: -5, max: 5, customText: value => '×' + (1 + value * 0.1).toFixed(1) },
    keywords: ['textarea', 'input', 'size'],
  }),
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
  setting('slider', 'assetWidth', {
    onChange: invalidateDisplay,
    options: {
      min: -1,
      max: 40,
      step: 1,
      customText: value => (value === -1 ? 'Unlimited' : value === 0 ? 'Hidden' : `${value} rem`),
    },
    keywords: ['asset', 'width'],
  }),
  setting('slider', 'animationDurationMultiplier', {
    setValue: (db, value) => {
      db.animationDurationMultiplier = normalizeAnimationDurationMultiplier(value)
    },
    onChange: () => updateAnimationDurationMultiplier(),
    options: { min: 0, max: 2, step: 0.05, fixed: 2, defaultValue: 1 },
    keywords: ['animation', 'speed'],
  }),
  setting('slider', 'settingsCloseButtonSize', {
    options: { min: 16, max: 48, step: 1 },
    keywords: ['settings', 'close', 'button', 'size'],
  }),
]

export const displayOtherHomeItems: SettingItem[] = [
  setting('check', 'showSavingIcon', { keywords: ['saving', 'icon'] }),
  setting('check', 'showRequestStatus', { keywords: ['request', 'status', 'toast', 'token', 'thinking'] }),
  setting('check', 'hideRecentChats', { keywords: ['recent', 'chats', 'conversation', 'list', 'hide'] }),
  setting('check', 'hideRealm', { keywords: ['realm', 'hide'] }),
  setting('check', 'hidePublicStats', {
    options: { reverse: true },
    onChange: hidden => {
      void syncPublicStatsVisibility(!!hidden)
    },
    keywords: ['statistics', 'stats', 'privacy', 'network', 'send', 'openrouter'],
  }),
]

const showChatImageSettings = (ctx: SettingContext) => !ctx.db.hideAllImages
export const displayOtherChatItems: SettingItem[] = [
  {
    id: 'display.textBorder',
    type: 'custom',
    labelKey: 'textBorder',
    helpKey: 'textBorder',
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
  setting('check', 'useAdditionalAssetsPreview', {
    condition: showChatImageSettings,
    keywords: ['additional', 'assets', 'preview'],
  }),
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
  setting('check', 'unformatQuotes', {
    onChange: invalidateDisplay,
    options: { reverse: true },
    keywords: ['quotes', 'formatting', 'enable'],
  }),
  setting('check', 'blockquoteStyling', { onChange: invalidateDisplay, keywords: ['blockquote', 'quote'] }),
  setting('check', 'cornerBracketStyling', { onChange: invalidateDisplay, keywords: ['corner', 'bracket', 'quote'] }),
  setting('check', 'customQuotes', { onChange: invalidateDisplay, keywords: ['custom', 'quotes'] }),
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

export const notificationItems: SettingMeta[] = [
  { id: 'sound.notification', labelKey: 'browserNotification', helpKey: 'descBrowserNotification' },
  { id: 'sound.message', labelKey: 'groupMessageNotification', helpKey: 'descMessageSound' },
  { id: 'sound.translate', labelKey: 'groupTranslateNotification', helpKey: 'descTranslateSound' },
]

export const soundVolumeItems: SettingItem[] = [
  {
    id: 'sound.messageVolume',
    type: 'slider',
    labelKey: 'groupMessageNotification',
    bindKey: 'messageSoundVolume',
    options: { min: 0, max: 100, step: 1 },
  },
  {
    id: 'sound.translateVolume',
    type: 'slider',
    labelKey: 'groupTranslateNotification',
    bindKey: 'translateSoundVolume',
    options: { min: 0, max: 100, step: 1 },
  },
  {
    id: 'sound.ttsVolume',
    type: 'slider',
    labelKey: 'ttsVoiceVolume',
    bindKey: 'ttsVolume',
    options: { min: 0, max: 100, step: 1 },
  },
]
