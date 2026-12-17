// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { DBState } from '../stores.svelte'
import { settingsPages, type SettingsPage } from './settingsMap'
import type { SettingMeta } from './types'
import { getLabel } from './utils'
import { searchSettings } from './searchIndex'

describe('settings search', () => {
  it('maps every setting once under a label that exists', () => {
    const items: SettingMeta[] = Object.values<SettingsPage>(settingsPages)
      .flatMap(page => page.tabs ?? [])
      .flatMap(tab => [...(tab.sections ?? []).flatMap(section => section.items), ...(tab.rows ?? [])])
    expect(items.filter(item => !getLabel(item)).map(item => item.id)).toEqual([])
    const ids = items.map(item => item.id)
    expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([])
  })

  it('indexes declarative setting keywords with their tab target', () => {
    const result = searchSettings('regenerate', { db: DBState.db }).find(entry => entry.itemId === 'acc.confirmReroll')
    expect(result).toMatchObject({
      page: settingsPages.accessibility,
      subTab: 0,
      rank: 1,
    })
  })
})
