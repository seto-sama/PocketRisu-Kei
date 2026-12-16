import { expect, it, vi } from 'vitest'
import type { Database, triggerscript } from './database.svelte'
import { setDatabase, setDatabaseLite } from './database.svelte'

vi.mock('../stores.svelte', () => ({ DBState: { db: {} }, selIdState: { selId: -1 } }))
vi.mock('../globalApi.svelte', () => ({
    forageStorage: { realStorage: null },
    downloadFile() {},
    saveAsset: async () => '',
}))
vi.mock('./autoStorage', () => ({ forageStorage: { realStorage: null } }))
vi.mock('../alert.svelte', () => ({ notifySuccess() {}, alertError() {} }))
vi.mock('../../lang', () => ({ language: {}, changeLanguage() {} }))

it.each([setDatabase, setDatabaseLite])(
    '%s stores V1 and deprecated V2 as current V2 while preserving Lua and empty lists',
    install => {
        const lua: triggerscript[] = [
            {
                comment: '',
                type: 'start',
                conditions: [],
                effect: [{ type: 'triggerlua', code: 'function onStart() end' }],
            },
        ]
        const database = {
            botPresets: [],
            formatingOrder: ['main'],
            characters: [
                {
                    chaId: 'synthetic-character',
                    chats: [],
                    triggerscript: [
                        {
                            comment: 'Legacy',
                            type: 'manual',
                            conditions: [],
                            effect: [{ type: 'setvar', var: 'counter', operator: '=', value: '1' }],
                        },
                    ],
                },
            ],
            modules: [
                {
                    id: 'old-v2',
                    trigger: [
                        {
                            comment: '',
                            type: 'manual',
                            conditions: [],
                            effect: [{ type: 'v2Header', code: '', indent: 0 }],
                        },
                        {
                            comment: 'Count',
                            type: 'manual',
                            conditions: [],
                            effect: [{ type: 'v2GetLorebookCount', outputVar: 'count', indent: 0 }],
                        },
                    ],
                },
                { id: 'lua', trigger: lua },
                { id: 'empty', trigger: [] },
                { id: 'absent' },
            ],
        } as unknown as Database

        install(database)

        expect(database.characters[0].triggerscript[0].effect[0].type).toBe('v2Header')
        expect(database.characters[0].triggerscript[1].effect[0]).toMatchObject({ type: 'v2SetVar', var: 'counter' })
        expect(database.modules[0].trigger[1].effect[0].type).toBe('v2GetLorebookCountNew')
        expect(database.modules[1].trigger).toEqual(lua)
        expect(database.modules[2].trigger).toEqual([])
        expect(database.modules[3]).not.toHaveProperty('trigger')
    },
)
