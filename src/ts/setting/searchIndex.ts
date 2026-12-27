import { language } from 'src/lang'
import { languageEnglish } from 'src/lang/en'
import { openSettings } from '../routing'
import { settingsMenu } from '../stores.svelte'
import { settingsPages, type SettingsPage } from './settingsMap'
import type { Database } from '../storage/database.svelte'
import type { SettingMeta } from './types'
import { hangulPattern } from '../util/hangulSearch'
import { checkCondition, getLabel } from './utils'

export interface SettingSearchResult {
  key: string
  label: string
  location: string
  page: SettingsPage
  subTab?: number
  itemId?: string
  rank: number
}

const pages: SettingsPage[] = Object.values(settingsPages)

const mappedItems = pages.flatMap(page =>
  (page.tabs ?? []).flatMap((tab, subTab) =>
    (tab.sections ?? []).flatMap(section =>
      section.items.map((item: SettingMeta) => ({ item, section, tab, page, subTab, itemId: item.id })),
    ),
  ),
)

export function searchSettings(rawQuery: string, db: Database): SettingSearchResult[] {
  const query = rawQuery.trim().toLowerCase()
  if (!query) return []
  const pattern = hangulPattern(query)
  const rankMatch = (labels: string[], keywords: string[] = [], helps: string[] = []) => {
    // Initial consonants would match almost any help text.
    if (pattern && labels.some(label => pattern.test(label))) return 0
    return [labels, keywords, helps].findIndex(texts => texts.some(text => text.toLowerCase().includes(query)))
  }
  const results: SettingSearchResult[] = []
  const add = (result: Omit<SettingSearchResult, 'rank'>, rank: number) => {
    if (rank >= 0) results.push({ ...result, rank })
  }
  for (const page of pages) {
    const label = page.label()
    add({ key: `${page.route}`, label, location: '', page, subTab: page.tabs && 0 }, rankMatch([label], page.keywords))
    page.tabs?.forEach((tab, subTab) => {
      if (!tab.keywords) return
      add(
        { key: `${page.route}:${subTab}`, label: tab.label(), location: label, page, subTab },
        rankMatch([tab.label()], tab.keywords),
      )
    })
  }
  for (const { item, section, tab, page, subTab, itemId } of mappedItems) {
    const ctx = { db, target: section.target?.(db) }
    if (!checkCondition(section, ctx) || !checkCondition(item, ctx)) continue
    const label = getLabel(item)
    const location = [page.label(), tab.label(), section.title?.()].filter(Boolean).join(' · ')
    const help = item.helpKey && language.help[item.helpKey]
    add(
      { key: itemId, label, location, page, subTab, itemId },
      rankMatch(
        [label, getLabel(item, languageEnglish)],
        item.keywords,
        help ? [help, languageEnglish.help[item.helpKey!]] : [],
      ),
    )
  }
  return results.sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label)).slice(0, 30)
}

export const findSettingItem = (itemId: string) => mappedItems.find(item => item.itemId === itemId)

export function openSettingItem(itemId: string): void {
  const target = findSettingItem(itemId)
  if (target) openSetting(target)
}

export function openSetting({ page, subTab, itemId }: Pick<SettingSearchResult, 'page' | 'subTab' | 'itemId'>): void {
  openSettings(page.route)
  if (subTab !== undefined && page.menuKey) settingsMenu[page.menuKey] = subTab
  if (itemId) scrollToSettingAnchor(itemId)
}

function scrollToSettingAnchor(itemId: string, attempt = 0): void {
  // Quick settings can show the same setting in the sidebar behind the settings window.
  const element = document.querySelector<HTMLElement>(`.rs-setting-cont [data-setting-id="${itemId}"]`)
  if (element) {
    element.scrollIntoView({ block: 'center' })
    // Reading layout between the two restarts the glow when the same setting is opened again.
    element.removeAttribute('data-setting-highlight')
    void element.offsetWidth
    element.setAttribute('data-setting-highlight', '')
  } else if (attempt < 40) requestAnimationFrame(() => scrollToSettingAnchor(itemId, attempt + 1))
}
