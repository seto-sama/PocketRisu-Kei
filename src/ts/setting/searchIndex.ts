import { language } from 'src/lang'
import { languageEnglish } from 'src/lang/en'
import { openSettings } from '../routing'
import { settingsMenu } from '../stores.svelte'
import { settingsPages, type SettingsPage } from './settingsMap'
import type { Database } from '../storage/database.svelte'
import type { SettingMeta } from './types'
import { checkCondition, getLabel } from './utils'

export interface SettingSearchResult {
  key: string
  label: string
  location: string
  help?: string
  page: SettingsPage
  subTab?: number
  itemId?: string
  rank: number
}
interface MappedItem {
  item: SettingMeta
  target?: (db: Database) => object | undefined
  page: SettingsPage
  subTab: number
  path: string[]
}

const pages: SettingsPage[] = Object.values(settingsPages)

function mappedItems(): MappedItem[] {
  return pages.flatMap(page =>
    (page.tabs ?? []).flatMap((tab, subTab) => {
      const path = [page.label(), tab.label()]
      return [
        ...(tab.sections ?? []).flatMap(({ title, target, items }) =>
          items.map(item => ({ item, target, page, subTab, path: title ? [...path, title()] : path })),
        ),
        ...(tab.rows ?? []).map(item => ({ item, page, subTab, path })),
      ]
    }),
  )
}

function rankMatch(query: string, labels: string[], keywords: string[] = [], helps: string[] = []): number {
  return [labels, keywords, helps].findIndex(texts => texts.some(text => text.toLowerCase().includes(query)))
}

export function searchSettings(rawQuery: string, db: Database): SettingSearchResult[] {
  const query = rawQuery.trim().toLowerCase()
  if (!query) return []
  const results: SettingSearchResult[] = []
  const add = (result: Omit<SettingSearchResult, 'rank'>, rank: number) => {
    if (rank >= 0) results.push({ ...result, rank })
  }
  for (const page of pages) {
    const label = page.label()
    add(
      { key: `${page.route}`, label, location: '', page, subTab: page.tabs && 0 },
      rankMatch(query, [label], page.keywords),
    )
    page.tabs?.forEach((tab, subTab) => {
      if (!tab.keywords) return
      add(
        { key: `${page.route}:${subTab}`, label: tab.label(), location: label, page, subTab },
        rankMatch(query, [tab.label()], tab.keywords),
      )
    })
  }
  for (const { item, target, page, subTab, path } of mappedItems()) {
    const label = getLabel(item)
    if (!label || !checkCondition(item, { db, target: target?.(db) })) continue
    const help = item.helpKey && language.help[item.helpKey]
    add(
      { key: item.id, label, location: path.join(' · '), help, page, subTab, itemId: item.id },
      rankMatch(
        query,
        [label, getLabel(item, languageEnglish)],
        item.keywords,
        help ? [help, languageEnglish.help[item.helpKey!]] : [],
      ),
    )
  }
  return results.sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label)).slice(0, 30)
}

export function openSettingItem(itemId: string): void {
  const target = mappedItems().find(({ item }) => item.id === itemId)
  if (target) openSetting({ ...target, itemId })
}

export function openSetting({ page, subTab, itemId }: Pick<SettingSearchResult, 'page' | 'subTab' | 'itemId'>): void {
  openSettings(page.route)
  if (subTab !== undefined && page.menuKey) settingsMenu[page.menuKey] = subTab
  if (itemId) scrollToSettingAnchor(itemId)
}

function scrollToSettingAnchor(itemId: string, attempt = 0): void {
  if (typeof document === 'undefined') return
  const escaped = globalThis.CSS?.escape ? CSS.escape(itemId) : itemId.replace(/["\\]/g, '\\$&')
  // Quick settings can show the same setting in the sidebar behind the settings window.
  const element = document.querySelector<HTMLElement>(`.rs-setting-cont [data-setting-id="${escaped}"]`)
  if (element) {
    element.scrollIntoView({ block: 'center' })
    // Reading layout between the two restarts the glow when the same setting is opened again.
    element.removeAttribute('data-setting-highlight')
    void element.offsetWidth
    element.setAttribute('data-setting-highlight', '')
  } else if (attempt < 40) requestAnimationFrame(() => scrollToSettingAnchor(itemId, attempt + 1))
}
