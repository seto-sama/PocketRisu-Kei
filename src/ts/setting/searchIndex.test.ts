// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { SettingsRoute } from '../routing'
import { DBState } from '../stores.svelte'
import { searchSettings } from './searchIndex'

describe('settings search', () => {
  it('indexes declarative setting keywords with their tab target', () => {
    const result = searchSettings('regenerate', { db: DBState.db }).find(entry => entry.itemId === 'acc.confirmReroll')
    expect(result).toMatchObject({
      route: SettingsRoute.Accessibility,
      subTab: 0,
      rank: 1,
    })
  })
})
