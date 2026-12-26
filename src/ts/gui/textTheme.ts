export const textThemeNames = ['standard', 'highcontrast', 'dusk', 'custom'] as const
export type TextThemeName = (typeof textThemeNames)[number]

export function normalizeTextTheme(theme: unknown): TextThemeName {
  return textThemeNames.includes(theme as TextThemeName) ? (theme as TextThemeName) : 'standard'
}

export const textThemeColorKeys = [
  'FontColorStandard',
  'FontColorItalic',
  'FontColorBold',
  'FontColorItalicBold',
  'FontColorQuote1',
  'FontColorQuote2',
] as const

export type TextThemeColors = Record<(typeof textThemeColorKeys)[number], string>
const quoteColors = { FontColorQuote1: '#8BE9FD', FontColorQuote2: '#FFB86C' }

export function presetTextThemeColors(
  theme: Exclude<TextThemeName, 'custom'>,
  type: 'light' | 'dark',
): TextThemeColors {
  if (theme === 'highcontrast') {
    return {
      FontColorStandard: type === 'dark' ? '#f8f8f2' : '#0f172a',
      FontColorItalic: '#F1FA8C',
      FontColorBold: '#8BE9FD',
      FontColorItalicBold: '#FFB86C',
      ...quoteColors,
    }
  }
  if (theme === 'dusk') {
    if (type === 'light') {
      return {
        FontColorStandard: '#45456b',
        FontColorItalic: '#8250d0',
        FontColorBold: '#c04a1c',
        FontColorItalicBold: '#a8583c',
        FontColorQuote1: '#2563d4',
        FontColorQuote2: '#ad5a08',
      }
    }
    return {
      FontColorStandard: '#d7d7e5',
      FontColorItalic: '#a293df',
      FontColorBold: '#e8c396',
      FontColorItalicBold: '#ebd1b2',
      FontColorQuote1: '#8ab4f8',
      FontColorQuote2: '#e0b280',
    }
  }
  const main = type === 'dark' ? '#fafafa' : '#0f172a'
  return {
    FontColorStandard: main,
    FontColorItalic: '#8C8D93',
    FontColorBold: main,
    FontColorItalicBold: '#8C8D93',
    ...quoteColors,
  }
}

export function effectiveTextThemeColors(
  theme: unknown,
  type: 'light' | 'dark',
  custom: TextThemeColors,
): TextThemeColors {
  const name = normalizeTextTheme(theme)
  if (name !== 'custom') return presetTextThemeColors(name, type)
  return {
    ...custom,
    FontColorQuote1: custom.FontColorQuote1 ?? quoteColors.FontColorQuote1,
    FontColorQuote2: custom.FontColorQuote2 ?? quoteColors.FontColorQuote2,
  }
}
