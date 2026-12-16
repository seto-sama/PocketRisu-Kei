import { describe, expect, it, vi } from 'vitest'
import { changeToThemePreset, getDatabase, saveCurrentThemePreset, setDatabase, type Database } from './database.svelte'

vi.mock('../stores.svelte', () => ({
    DBState: { db: {} },
    selIdState: { selId: -1 },
}))
vi.mock('../globalApi.svelte', () => ({
    forageStorage: { realStorage: null },
    saveAsset: async () => '',
}))
vi.mock('./autoStorage', () => ({ forageStorage: { realStorage: null } }))
vi.mock('../alert.svelte', () => ({ notifySuccess: () => {}, alertError: () => {} }))
vi.mock('../../lang', () => ({ language: {}, changeLanguage: () => {} }))

function initializeDatabase(settings: Record<string, unknown> = {}) {
    setDatabase(settings as unknown as Database)
    return getDatabase()
}

describe('theme presets', () => {
    it('assigns a distinct default theme ID to each database', () => {
        const first = initializeDatabase().themePresets[0]
        const second = initializeDatabase().themePresets[0]

        expect(first.id).toBeTruthy()
        expect(first.id).not.toBe(second.id)
    })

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

    it('saves zero values and retains PocketRisu fields on the original preset', () => {
        const db = initializeDatabase({
            animationDurationMultiplier: 0,
            themePresets: [{ id: 'theme', name: 'Imported', roundIcons: true }],
        })
        saveCurrentThemePreset(db)
        db.animationDurationMultiplier = 2
        changeToThemePreset(db.themePresetsId, false)

        expect(db.animationDurationMultiplier).toBe(0)
        expect(db.themePresets[0]).toMatchObject({ roundIcons: true })
        expect(db).not.toHaveProperty('roundIcons')
    })
})
