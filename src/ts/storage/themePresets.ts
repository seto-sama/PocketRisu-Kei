import { defaultColorScheme, normalizeColorScheme } from '../../../server/utils/colorScheme.js'
import { normalizeTextTheme } from '../gui/textTheme'
import { DEFAULT_TEXT_BORDER_COLOR, DEFAULT_TEXT_SCREEN_COLOR } from '../gui/textOutline'
import { cloneStoredValue } from './cloneStoredValue'
import { createEntityId } from '../id'
import { presetSettingKeys } from '../preset/collection'
import type { Database, themePreset } from './databaseTypes'

const supportedThemes = new Set(['', 'standardRisu', 'waifu', 'mobilechat', 'customHTML'])

export function normalizeTheme(theme: string | undefined | null): string {
  return typeof theme === 'string' && supportedThemes.has(theme) ? theme : ''
}

export function supportsCustomChatBackdrop(theme: string | undefined | null): boolean {
  return theme === 'waifu' || theme === 'mobilechat'
}
export type StickyChatToolbarVariant = 'footer' | 'floating' | null

export function getStickyChatToolbarVariant(theme: string | undefined | null): StickyChatToolbarVariant {
  if (theme === '') return 'footer'
  if (theme === 'standardRisu' || theme === 'waifu') return 'floating'
  return null
}

export const themePresetTemplate: themePreset = {
  id: '',
  name: 'New Theme',
  theme: '',
  standardChatWidth: 'standard',
  guiHTML: '',
  customCSS: '',
  waifuWidth: 100,
  colorSchemeName: 'default',
  colorScheme: structuredClone(defaultColorScheme),
  textTheme: 'standard',
  customTextTheme: {
    FontColorStandard: '#f8f8f2',
    FontColorBold: '#f8f8f2',
    FontColorItalic: '#8C8D93',
    FontColorItalicBold: '#8C8D93',
    FontColorQuote1: '#8BE9FD',
    FontColorQuote2: '#FFB86C',
  },
  font: 'default',
  customFont: '',
  zoomsize: 120,
  lineHeight: 1.3,
  iconsize: 70,
  textAreaSize: 0,
  textAreaTextSize: 0,
  sideBarSize: 0,
  radiusScale: 1,
  animationDurationMultiplier: 1,
  showFirstMessagePages: false,
  hideRealm: false,
  hideAllImages: false,
  preloadChatImages: true,
  customBackground: '',
  textScreenColor: DEFAULT_TEXT_SCREEN_COLOR,
  textBorder: false,
  textBorderColor: DEFAULT_TEXT_BORDER_COLOR,
  showSavingIcon: false,
  useLegacyGUI: false,
  unformatQuotes: false,
  blockquoteStyling: false,
  cornerBracketStyling: false,
  customQuotes: false,
  customQuotesData: ['"', '"', '\u2018', '\u2019'],
}

export const themePresetFields = presetSettingKeys(themePresetTemplate)
type ThemeFields = Partial<Record<(typeof themePresetFields)[number], unknown>>

export const themeScaleMax = { radiusScale: 1.5, animationDurationMultiplier: 2 }

export function normalizeThemeScale(key: keyof typeof themeScaleMax, value: unknown): number {
  const max = themeScaleMax[key]
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(0, value)) : 1
}

export function normalizeThemeSettings(
  data: Pick<themePreset, 'theme' | 'textTheme' | 'colorScheme' | 'radiusScale' | 'animationDurationMultiplier'>,
) {
  data.radiusScale = normalizeThemeScale('radiusScale', data.radiusScale)
  data.animationDurationMultiplier = normalizeThemeScale(
    'animationDurationMultiplier',
    data.animationDurationMultiplier,
  )
  data.theme = normalizeTheme(data.theme)
  data.textTheme = normalizeTextTheme(data.textTheme)
  data.colorScheme = normalizeColorScheme(data.colorScheme) ?? structuredClone(defaultColorScheme)
}

export function saveThemePreset(db: Database) {
  if (!Array.isArray(db.themePresets)) db.themePresets = []
  const presets = db.themePresets
  const current = presets[db.themePresetsId]
  const saved: themePreset = {
    ...current,
    id: current?.id ?? createEntityId(),
    name: current?.name ?? 'Default',
    tagIds: cloneStoredValue(current?.tagIds),
  }
  const target: ThemeFields = saved
  for (const key of themePresetFields) {
    target[key] = cloneStoredValue(db[key])
  }
  saved.theme = normalizeTheme(db.theme)
  saved.textTheme = normalizeTextTheme(db.textTheme)
  if (!current) db.themePresetsId = presets.length
  presets[db.themePresetsId] = saved
}

export function applyThemePreset(db: Database, id: number) {
  const preset = db.themePresets[id]
  if (!preset) return
  db.themePresetsId = id
  const target: ThemeFields = db
  for (const key of themePresetFields) {
    target[key] = cloneStoredValue(preset[key] ?? themePresetTemplate[key])
  }
  normalizeThemeSettings(db)
}
