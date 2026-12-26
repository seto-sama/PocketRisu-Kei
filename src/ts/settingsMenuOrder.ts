import { completeMenuOrder } from './composerMenuOrder'
import { normalizeMenuKeys } from './sidebarMenuOrder'

export const SETTINGS_MENU_SEARCH = 'core:search'
const SETTINGS_MENU_LANGUAGE = 'core:10'
const DEFAULT_SETTINGS_MENU_ORDER = [
  SETTINGS_MENU_SEARCH,
  'core:16',
  'core:17',
  'core:12',
  'core:2',
  SETTINGS_MENU_LANGUAGE,
  'core:4',
  'core:3',
  'core:11',
  'core:25',
  'core:6',
  'core:23',
  'core:21',
  'core:22',
  'core:24',
] as const

export function settingsMenuKey(route: number): string {
  return `core:${route}`
}

export function normalizeSettingsMenuOrder(value: unknown): string[] {
  const known: readonly string[] = DEFAULT_SETTINGS_MENU_ORDER
  return completeMenuOrder(
    normalizeMenuKeys(value).filter(key => known.includes(key)),
    known,
  )
}
