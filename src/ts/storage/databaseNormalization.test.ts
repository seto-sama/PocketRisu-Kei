import type { Chat, Database, character } from './database.svelte'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
    normalizePersonaSelection,
    normalizeSystemRoleReplacement,
    setDatabase,
    setDatabaseLite,
    saveCurrentPreset,
    getCurrentChat,
    loadTogglesFromChat,
    saveTogglesToChat,
    initializeToggleValues,
    applyToggleValues,
} from './database.svelte'
import { EntityBaseline } from './entityBaseline'
import { isChatStub } from './chatStub'
import { DBState } from '../stores.svelte'
import { setChatPage } from './chatSelection.svelte'

vi.mock('../stores.svelte', () => ({
    DBState: { db: {} },
    selIdState: { selId: 0 },
}))
vi.mock('../globalApi.svelte', () => ({
    forageStorage: { realStorage: null },
    downloadFile: () => {},
    saveAsset: async () => '',
}))
vi.mock('./autoStorage', () => ({ forageStorage: { realStorage: null } }))
vi.mock('../alert.svelte', () => ({ notifySuccess: () => {}, alertError: () => {} }))
vi.mock('../../lang', () => ({ language: {}, changeLanguage: () => {} }))

beforeEach(() => {
    DBState.db = {} as Database
})

describe('persona module toggles', () => {
    it('uses the selected persona modules while chat binding is hidden', () => {
        const database = {
            globalChatVariables: {},
            showPersonaInSidebar: false,
            selectedPersona: 0,
            personas: [{ id: 'global' }, { id: 'bound' }],
            personaEnabledModules: { global: ['global-module'], bound: ['bound-module'] },
            modules: [
                { id: 'global-module', customModuleToggle: 'global=Global' },
                { id: 'bound-module', customModuleToggle: 'bound=Bound' },
            ],
        } as unknown as Database
        const chat = { bindedPersona: 'bound' } as Chat
        const character = {} as character

        initializeToggleValues(database, character, chat)
        expect(database.globalChatVariables).toEqual({ toggle_global: '0' })
        database.showPersonaInSidebar = true
        database.globalChatVariables = {}
        initializeToggleValues(database, character, chat)
        expect(database.globalChatVariables).toEqual({ toggle_bound: '0' })
        expect(chat.bindedPersona).toBe('bound')
    })
})

describe('hidden chat toggle binding', () => {
    it('ignores saved bindings on chat switch and does not save changes', () => {
        const savedToggleValues = { toggle_test: 'saved' }
        const chat: Chat = { savedToggleValues, message: [], note: '', name: '', localLore: [] }
        DBState.db = {
            disableToggleBinding: true,
            globalChatVariables: { toggle_test: 'current' },
            characters: [{ chats: [chat] }],
        } as unknown as Database

        loadTogglesFromChat(chat)
        saveTogglesToChat()

        expect(DBState.db.globalChatVariables.toggle_test).toBe('current')
        expect(chat.savedToggleValues).toEqual({ toggle_test: 'saved' })

        DBState.db.disableToggleBinding = false
        loadTogglesFromChat(chat)
        expect(DBState.db.globalChatVariables.toggle_test).toBe('saved')
    })
})

describe('chat toggle pins', () => {
    it('pins defaults for existing toggles and restores them while preserving later toggles', () => {
        const chat: Chat = { message: [], note: '', name: '', localLore: [] }
        DBState.db = {
            customPromptTemplateToggle:
                'value=Value=text\nflag=Flag\nchoice=Choice=select=First,Second\ntext=Text=text\nheading=Heading=caption',
            globalChatVariables: { toggle_value: 'pinned', toggle_orphan: 'orphan', other: 'untouched' },
            characters: [{ customModuleToggle: 'character=Character', chats: [chat] }],
        } as unknown as Database

        saveTogglesToChat()
        expect(chat.savedToggleValues).toEqual({
            toggle_value: 'pinned',
            toggle_flag: '0',
            toggle_choice: '0',
            toggle_text: '',
            toggle_character: '0',
            toggle_orphan: 'orphan',
        })
        expect(DBState.db.globalChatVariables).toEqual({ ...chat.savedToggleValues, other: 'untouched' })

        DBState.db.modules = [{ id: 'new-module', customModuleToggle: 'later=Later=text' }] as any
        DBState.db.enabledModules = ['new-module']
        Object.assign(DBState.db.globalChatVariables, {
            toggle_value: 'changed',
            toggle_flag: '1',
            toggle_choice: '1',
            toggle_text: 'changed',
            toggle_character: '1',
            toggle_later: 'keep',
            toggle_orphan: 'changed',
        })
        loadTogglesFromChat(chat)

        expect(DBState.db.globalChatVariables).toEqual({
            ...chat.savedToggleValues,
            toggle_later: 'keep',
            other: 'untouched',
        })
    })

    it('resets missing preset values to control defaults and preserves explicit values', () => {
        DBState.db = {
            customPromptTemplateToggle:
                'value=Value=text\nflag=Flag\nchoice=Choice=select=First,Second\narea=Area=textarea',
            globalChatVariables: {
                toggle_value: 'old',
                toggle_flag: '1',
                toggle_choice: '1',
                toggle_area: 'old',
                other: 'keep',
            },
            characters: [],
        } as unknown as Database
        applyToggleValues({ toggle_value: '', toggle_orphan: 'null' })
        expect(DBState.db.globalChatVariables).toEqual({
            toggle_value: '',
            toggle_flag: '0',
            toggle_choice: '0',
            toggle_area: '',
            toggle_orphan: 'null',
            other: 'keep',
        })
    })
})

describe('database chat normalization', () => {
    it('keeps the current chat across database replacement and reordering', () => {
        const database = (ids: string[]) =>
            ({
                characters: [{ chaId: 'selection-test', chats: ids.map(id => ({ id, _stub: true })) }],
            }) as any
        setDatabaseLite(database(['a', 'c', 'b']))
        setChatPage(DBState.db.characters[0], 1)
        setDatabaseLite(database(['b', 'a', 'c']))
        expect(getCurrentChat().id).toBe('c')
        expect(DBState.db.characters[0]).not.toHaveProperty('chatPage')
    })

    it('preserves server stubs while assigning ids to hydrated messages', () => {
        const stub = { id: 'stub-chat', name: 'Stub', _stub: true }
        const full: {
            id: string
            name: string
            message: Array<{ role: string; data: string; chatId?: string }>
        } = {
            id: 'full-chat',
            name: 'Full',
            message: [{ role: 'user', data: 'Hello' }],
        }
        const database = {
            characters: [{ chats: [stub, full] }],
        } as any

        setDatabaseLite(database)

        expect(isChatStub(stub)).toBe(true)
        expect(stub).not.toHaveProperty('message')
        expect(full.message[0].chatId).toEqual(expect.any(String))
    })
})

describe('database settings normalization', () => {
    function loadDatabase(settings: Record<string, unknown> = {}) {
        setDatabase(settings as unknown as Database)
        return DBState.db
    }

    it('initializes the collections required for the first save', () => {
        const db = loadDatabase()
        expect(db).toMatchObject({
            characters: [],
            botPresets: [{ id: expect.any(String) }],
            modules: [],
            personas: [{ id: expect.any(String) }],
            pluginCustomStorage: {},
        })
    })

    it('migrates legacy switches without overwriting a custom sound or zero volume', () => {
        const db = loadDatabase({
            playMessage: true,
            messageSound: 'custom',
            messageSoundVolume: 0,
            playMessageOnTranslateEnd: false,
            translateSound: 'custom',
            keepSessionAlive: 'pip',
        })

        expect(db).toMatchObject({
            messageSound: 'custom',
            messageSoundVolume: 0,
            translateSound: 'silent',
            keepSessionAlive: true,
        })
        expect(db).not.toHaveProperty('playMessage')
        expect(db).not.toHaveProperty('playMessageOnTranslateEnd')
    })

    it('seeds the memory prompt once and keeps subsequent edits on reload', () => {
        const db = loadDatabase({ supaMemoryPrompt: 'seed' })
        const preset = db.hypaV3Presets[0]
        expect(preset.settings.summarizationPrompt).toBe('seed')

        const id = preset.id
        preset.settings.summarizationPrompt = 'edited'
        setDatabase(db)

        expect(db).toMatchObject({
            supaMemoryPrompt: 'seed',
            hypaV3Presets: [{ id, settings: { summarizationPrompt: 'edited' } }],
        })
    })

    it('retains legacy database and preset fields when saving edits', async () => {
        const legacy = {
            additionalPrompt: 'legacy prompt',
            descriptionPrefix: 'legacy prefix',
            presetChain: 'legacy-preset',
            customModels: [{ id: 'xcustom:::legacy', opaque: true }],
            modelPresetLocalRegistryOnly: true,
            modelRegistrySeen: { legacy: 1 },
            useCustomModelRegistry: true,
            modelProfileRegistryBaseUrl: 'https://legacy.example',
            aiModel: 'legacy-main',
            subModel: 'legacy-sub',
            promptPreprocess: true,
            instructChatTemplate: 'synthetic-template',
            JinjaTemplate: 'synthetic-jinja',
            useInstructPrompt: true,
        }
        const db = loadDatabase({
            ...structuredClone(legacy),
            comfyConfig: { posNodeID: '4', negNodeID: '5', timeout: 0 },
            botPresets: [{ id: 'preset', promptPreprocess: false, JinjaTemplate: 'preset-template' }],
            hypaV3Presets: [{ id: 'memory', settings: { summarizationModel: 'legacy', queryChatCount: 'invalid' } }],
            imageGenerationPresets: [{ id: 'image', settings: { comfyConfig: { posNodeID: '9' } } }],
        })
        const baseline = new EntityBaseline()
        await baseline.init(db)

        db.reasoningEffort = 2
        db.comfyConfig.workflow = 'edited'
        saveCurrentPreset()
        await baseline.set(db)

        expect(baseline.getBaselineSnapshot()).toMatchObject({
            ...legacy,
            comfyConfig: { posNodeID: '4', negNodeID: '5', timeout: 0, workflow: 'edited' },
            botPresets: [{ reasonEffort: 2, promptPreprocess: false, JinjaTemplate: 'preset-template' }],
            hypaV3Presets: [{ settings: { summarizationModel: 'legacy', queryChatCount: expect.any(Number) } }],
            imageGenerationPresets: [{ settings: { comfyConfig: { posNodeID: '9', timeout: 0 } } }],
        })
    })

    it('rebuilds an empty persona list and resets its selection', () => {
        const database = {
            username: 'User',
            userIcon: 'icon.png',
            userNote: 'note',
            personas: [],
            selectedPersona: 4,
        } as Database

        normalizePersonaSelection(database)

        expect(database.personas).toEqual([
            {
                id: expect.any(String),
                name: 'User',
                personaPrompt: '',
                icon: 'icon.png',
                note: 'note',
                largePortrait: false,
            },
        ])
        expect(database.selectedPersona).toBe(0)
    })

    it('clamps a stale persona index without replacing valid personas', () => {
        const personas = [
            { id: 'a', name: 'A' },
            { id: 'b', name: 'B' },
        ]
        const database = { personas, selectedPersona: 2 } as Database

        normalizePersonaSelection(database)

        expect(database.personas).toBe(personas)
        expect(database.selectedPersona).toBe(0)
    })

    it('normalizes an empty system role replacement to user', () => {
        expect(normalizeSystemRoleReplacement('')).toBe('user')
        expect(normalizeSystemRoleReplacement('assistant')).toBe('assistant')
    })
})
