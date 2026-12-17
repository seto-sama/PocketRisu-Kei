import { describe, expect, it, vi } from 'vitest'
import { changeToThemePreset, getDatabase, setDatabase, type Database } from './database.svelte'

vi.mock('../stores.svelte', () => ({ DBState: { db: {} }, selIdState: { selId: -1 } }))
vi.mock('../globalApi.svelte', () => ({ forageStorage: {}, saveAsset: async () => '' }))
vi.mock('./client', () => ({ forageStorage: {} }))
vi.mock('../alert.svelte', () => ({ notifySuccess: () => {}, alertError: () => {} }))
vi.mock('../../lang', () => ({ language: {}, changeLanguage: () => {} }))

function initializeDatabase(settings: Record<string, unknown> = {}) {
  setDatabase(settings as unknown as Database)
  return getDatabase()
}

describe('theme presets', () => {
  it('resets fields missing from an older preset to template defaults', () => {
    const db = initializeDatabase({
      animationDurationMultiplier: 1.5,
      zoomsize: 80,
      textBorder: true,
      customQuotes: true,
      themePresets: [{ id: 'old', name: 'Old' }],
    })
    changeToThemePreset(0, false)
    expect(db).toMatchObject({
      animationDurationMultiplier: 1,
      zoomsize: 120,
      textBorder: false,
      customQuotes: false,
    })
    expect(db.themePresets[0]).toEqual({ id: 'old', name: 'Old' })
  })
})
