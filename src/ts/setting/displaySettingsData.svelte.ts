import ColorSchemeColor from 'src/lib/Setting/Pages/Display/ColorSchemeColor.svelte'
import TextThemeColor from 'src/lib/Setting/Pages/Display/TextThemeColor.svelte'
import NotificationToggle from 'src/lib/Setting/Pages/Display/NotificationToggle.svelte'
import SoundSetting from 'src/lib/Setting/Pages/Sound/SoundSetting.svelte'
import ColorSchemeSelect, { legacySchemes } from 'src/lib/Setting/Pages/Display/ColorSchemeSelect.svelte'
import CustomBackgroundToggle from 'src/lib/Setting/Pages/Display/CustomBackgroundToggle.svelte'
import NullableTextColorToggle from 'src/lib/Setting/Pages/Display/NullableTextColorToggle.svelte'
import { settingGroup } from './boundSetting'
import type { SettingContext, SettingItem } from './types'
import { normalizeThemeScale, themeScaleMax } from '../storage/themePresets'
import { updateAnimationDurationMultiplier } from '../gui/animation'
import { updateGuisize } from '../gui/guisize'
import { languageEnglish } from 'src/lang/en'
import { changeColorSchemeType, updateTextThemeAndCSS } from '../gui/colorscheme'
import type { CommandPaletteAppearance } from '../gui/commandPaletteAppearance'
import { withPaletteUndo } from '../gui/paletteUndo'
import type { TextThemeColors } from '../gui/textTheme'
import { DEFAULT_TEXT_BORDER_COLOR, DEFAULT_TEXT_SCREEN_COLOR } from '../gui/textOutline'
import { PRODUCT_BASE_NAME } from '../branding'
import { localFontFamilies } from 'virtual:pocketrisu-local-font-families'
import { supportsCustomChatBackdrop } from '../storage/database.svelte'
import { notificationState } from '../pushNotifications.svelte'
import { syncPublicStatsVisibility } from '../publicStats.svelte'
import { DBState, invalidateDisplay } from '../stores.svelte'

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
  {
    id: 'display.waifuWidth',
    type: 'slider',
    labelKey: 'standardChatWidth',
    helpKey: 'standardChatWidth',
    bindKey: 'waifuWidth',
    condition: ctx => ctx.db.theme === 'waifu',
    options: {
      min: 50,
      max: 200,
      clampInput: true,
    },
    keywords: ['waifu', 'width'],
  },
  {
    id: 'display.customBackground',
    type: 'custom',
    component: CustomBackgroundToggle,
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
    component: NullableTextColorToggle,
    componentProps: {
      field: 'textScreenColor',
      defaultColor: DEFAULT_TEXT_SCREEN_COLOR,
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
    component: ColorSchemeSelect,
    labelKey: 'colorScheme',
    helpKey: 'colorScheme',
    keywords: ['color', 'scheme', 'theme'],
  },
  {
    id: 'display.legacyColorSchemes',
    type: 'check',
    labelKey: 'showLegacyColorSchemes',
    getValue: () => legacySchemes.visible,
    setValue: (_db, visible: boolean) => {
      legacySchemes.visible = visible
    },
    condition: ({ db }) => db.colorSchemeName !== 'custom',
  },
  {
    id: 'display.darkMode',
    type: 'check',
    labelKey: 'darkMode',
    helpKey: 'darkMode',
    getValue: db => db.colorScheme?.type === 'dark',
    setValue: (db, dark: boolean) =>
      withPaletteUndo(() => {
        db.colorSchemeName = 'custom'
        changeColorSchemeType(dark ? 'dark' : 'light')
      }),
  },
  ...Object.keys(languageEnglish.colorSchemeLabels).map((color): SettingItem => ({
    id: `display.color.${color}`,
    type: 'custom',
    labelKey: `colorSchemeLabels.${color}`,
    component: ColorSchemeColor,
    componentProps: { color },
  })),
]

export const displayThemeTextPaletteSettingsItems: SettingItem[] = [
  {
    id: 'display.textTheme',
    type: 'select',
    labelKey: 'textColor',
    helpKey: 'textColor',
    getValue: db => db.textTheme,
    setValue: (db, theme: string) =>
      withPaletteUndo(() => {
        db.textTheme = theme
        updateTextThemeAndCSS()
      }),
    options: {
      selectOptions: [
        { value: 'standard', labelKey: 'classicRisu' },
        { value: 'highcontrast', labelKey: 'highcontrast' },
        { value: 'custom', label: 'Custom' },
      ],
    },
    keywords: ['text', 'color', 'theme'],
  },
  ...Object.entries({
    FontColorStandard: 'normalText',
    FontColorItalic: 'italicText',
    FontColorBold: 'boldText',
    FontColorItalicBold: 'italicBoldText',
    FontColorQuote1: 'singleQuoteText',
    FontColorQuote2: 'doubleQuoteText',
  } satisfies Record<keyof TextThemeColors, string>).map(([color, labelKey]): SettingItem => ({
    id: `display.textColor.${color}`,
    type: 'custom',
    labelKey,
    component: TextThemeColor,
    componentProps: { color },
  })),
]

const sizeStepItem = (key: 'textAreaTextSize' | 'sideBarSize', rest: Partial<SettingItem>) =>
  setting('select', key, {
    getValue: db => String(db[key]),
    setValue: (db, step) => {
      db[key] = Number(step)
    },
    options: {
      selectOptions: ['×1.0', '×1.25', '×1.5', '×1.75'].map((label, step) => ({ value: String(step), label })),
    },
    ...rest,
  })

export const displayChatTextItems: SettingItem[] = [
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
    id: 'display.textBorder',
    type: 'custom',
    labelKey: 'textBorder',
    helpKey: 'textBorder',
    component: NullableTextColorToggle,
    componentProps: {
      field: 'textBorderColor',
      toggleField: 'textBorder',
      defaultColor: DEFAULT_TEXT_BORDER_COLOR,
    },
    keywords: ['text', 'outline', 'shadow', 'color'],
  },
  setting('check', 'unformatQuotes', {
    onChange: invalidateDisplay,
    options: { reverse: true },
    helpLink: { labelKey: 'textColorPalette', settingId: 'display.textTheme' },
    keywords: ['quotes', 'formatting', 'enable'],
  }),
  setting('check', 'blockquoteStyling', { onChange: invalidateDisplay, keywords: ['blockquote', 'quote'] }),
  setting('check', 'cornerBracketStyling', { onChange: invalidateDisplay, keywords: ['corner', 'bracket', 'quote'] }),
  setting('check', 'customQuotes', { onChange: invalidateDisplay, keywords: ['custom', 'quotes'] }),
  ...(
    [
      ['leadingDoubleQuote', 'customQuotesDoubleLeading', ['double', 'leading']],
      ['trailingDoubleQuote', 'customQuotesDoubleTrailing', ['double', 'trailing']],
      ['leadingSingleQuote', 'customQuotesSingleLeading', ['single', 'leading']],
      ['trailingSingleQuote', 'customQuotesSingleTrailing', ['single', 'trailing']],
    ] as const
  ).map(([labelKey, helpKey, keywords], index): SettingItem => ({
    id: `display.${labelKey}`,
    type: 'text',
    labelKey,
    helpKey,
    condition: ({ db }) => db.customQuotes,
    getValue: db => db.customQuotesData?.[index] ?? '',
    setValue: (db, value: string) => {
      db.customQuotesData ??= ['"', '"', "'", "'"]
      db.customQuotesData[index] = value
    },
    onChange: invalidateDisplay,
    keywords: ['quote', ...keywords],
  })),
]

function themeScale(key: keyof typeof themeScaleMax, keywords: string[], onChange?: () => void) {
  return setting('slider', key, {
    setValue: (db, value) => {
      db[key] = normalizeThemeScale(key, value)
    },
    onChange,
    options: { min: 0, max: themeScaleMax[key], step: 0.05, fixed: 2, defaultValue: 1 },
    keywords,
  })
}

export const displaySizeItems: SettingItem[] = [
  setting('slider', 'textAreaSize', {
    options: { min: -5, max: 5, customText: value => '×' + (1 + value * 0.1).toFixed(1) },
    keywords: ['textarea', 'input', 'size'],
  }),
  sizeStepItem('textAreaTextSize', { keywords: ['textarea', 'text', 'size'] }),
  sizeStepItem('sideBarSize', { onChange: () => updateGuisize(), keywords: ['sidebar', 'size'] }),
  themeScale('radiusScale', ['corner', 'radius', 'roundness']),
  themeScale('animationDurationMultiplier', ['animation', 'speed'], updateAnimationDurationMultiplier),
]

export const displayHomeItems: SettingItem[] = [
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

const paletteSlider = (
  key: Exclude<keyof CommandPaletteAppearance, 'background'>,
  helpKey: SettingItem['helpKey'],
  max: number,
  condition?: SettingItem['condition'],
): SettingItem => ({
  id: `display.commandPalette.${key}`,
  type: 'slider',
  labelKey: `commandPalette.${key}`,
  helpKey,
  bindPath: `commandPalette.${key}`,
  options: { min: 0, max, clampInput: true },
  condition,
})
const hasPaletteBackground = ({ db }: SettingContext) => !!db.commandPalette.background
export const commandPaletteItems: SettingItem[] = [
  {
    id: 'display.commandPalette.background',
    type: 'custom',
    labelKey: 'commandPalette.background',
    helpKey: 'commandPaletteBackground',
    component: CustomBackgroundToggle,
    componentProps: {
      read: () => DBState.db.commandPalette.background,
      write: (path: string) => (DBState.db.commandPalette.background = path),
    },
  },
  paletteSlider('backgroundOpacity', 'commandPaletteBackgroundOpacity', 100, hasPaletteBackground),
  paletteSlider('backgroundBlur', 'commandPaletteBackgroundBlur', 40, hasPaletteBackground),
  paletteSlider('panelOpacity', 'commandPalettePanelOpacity', 100),
  paletteSlider('backdropBlur', 'commandPaletteBackdropBlur', 60),
]

const showChatImageSettings = (ctx: SettingContext) => !ctx.db.hideAllImages
export const displayChatImageItems: SettingItem[] = [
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
  {
    id: 'display.iconsize',
    type: 'slider',
    labelKey: 'iconSize',
    helpKey: 'iconSize',
    bindKey: 'iconsize',
    options: { min: 50, max: 200 },
    keywords: ['icon', 'size'],
  },
]

export const displayBlurItems: SettingItem[] = [
  setting('slider', 'glassOpacity', {
    options: { min: 0, max: 100, clampInput: true },
    keywords: ['glass', 'opacity', 'transparent', 'toolbar', 'tooltip', '투명', '툴바', '툴팁'],
  }),
  setting('slider', 'glassBlur', {
    options: { min: 0, max: 40, clampInput: true },
    keywords: ['glass', 'blur', 'backdrop', 'toolbar', 'tooltip', '흐림', '툴바', '툴팁'],
  }),
]

export const notificationItems: SettingItem[] = [
  {
    id: 'sound.notification',
    type: 'custom',
    labelKey: 'browserNotification',
    helpKey: 'descBrowserNotification',
    component: NotificationToggle,
    componentProps: { option: 'subscribed' },
  },
  {
    id: 'sound.notificationCharacter',
    type: 'custom',
    labelKey: 'notificationShowCharacter',
    helpKey: 'notificationShowCharacter',
    condition: () => notificationState.subscribed,
    component: NotificationToggle,
    componentProps: { option: 'showCharacter' },
  },
  {
    id: 'sound.message',
    type: 'custom',
    labelKey: 'groupMessageNotification',
    helpKey: 'descMessageSound',
    component: SoundSetting,
    componentProps: { event: 'message' },
  },
  {
    id: 'sound.translate',
    type: 'custom',
    labelKey: 'groupTranslateNotification',
    helpKey: 'descTranslateSound',
    component: SoundSetting,
    componentProps: { event: 'translate' },
  },
]

export const soundVolumeItems = (
  [
    ['messageSoundVolume', 'groupMessageNotification'],
    ['translateSoundVolume', 'groupTranslateNotification'],
    ['ttsVolume', 'ttsVoiceVolume'],
  ] as const
).map(([bindKey, labelKey]): SettingItem => ({
  id: `sound.${bindKey}`,
  type: 'slider',
  labelKey,
  bindKey,
  options: { min: 0, max: 100 },
}))
