import { describe, expect, it, vi } from 'vitest'

vi.mock('../stores.svelte', () => ({
    DBState: { db: {} },
    selIdState: { selId: -1 },
    applyCustomCSS: () => {},
    uiState: {},
}))
vi.mock('../../lang', () => ({ language: {}, changeLanguage: () => {} }))

const legacyAliases = ['bgcolor', 'borderc', 'darkBorderc', 'darkbutton', 'textcolor', 'textcolor2', 'draculared']

describe('changeColorScheme', () => {
    it('applies every built-in palette without leaking display metadata into the DB', async () => {
        const { DBState } = await import('../stores.svelte')
        const { colorSchemes, changeColorScheme } = await import('./colorscheme')
        for (const [name, definition] of Object.entries(colorSchemes)) {
            DBState.db = {} as typeof DBState.db
            changeColorScheme(name)
            expect(DBState.db.colorSchemeName).toBe(name)
            expect(DBState.db.colorScheme).not.toBe(definition.colors)
            expect(DBState.db.colorScheme).toMatchObject(definition.colors)
            for (const key of ['label', 'legacy', 'colors', ...legacyAliases]) {
                expect(DBState.db.colorScheme).not.toHaveProperty(key)
            }
        }
    })
})
