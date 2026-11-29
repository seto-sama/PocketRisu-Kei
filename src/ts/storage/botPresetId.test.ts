import { describe, test, expect, beforeEach, vi } from 'vitest'
import * as databaseModule from './database.svelte'
import { downloadPreset } from '../preset/presetFiles'
import * as storesModule from '../stores.svelte'
import { forageStorage, requestImmediateSave } from '../globalApi.svelte'
import { downloadFile } from '../download'
import { notifySuccess } from '../alert.svelte'

// Isolate preset state transitions from storage and plugin startup.

vi.mock('../stores.svelte', () => {
    const state: { db: any } = { db: {} }
    return {
        DBState: state,
        selIdState: { selId: -1 },
    }
})

vi.mock('../globalApi.svelte', () => ({
    forageStorage: { realStorage: null, encodeFile: vi.fn(async () => Uint8Array.of(1, 2)) },
    requestImmediateSave: vi.fn(async () => {}),
    saveAsset: () => Promise.resolve(''),
}))

vi.mock('../download', () => ({ downloadFile: vi.fn(async () => {}) }))

vi.mock('./autoStorage', () => ({ forageStorage: { realStorage: null } }))

vi.mock('../alert.svelte', () => ({
    notifySuccess: vi.fn(),
    alertError: () => {},
}))

vi.mock('../../lang', () => ({
    language: {},
    changeLanguage: () => {},
}))

const {
    applyHypaPresetIntegration,
    createBotPresetTemplate,
    changeToPreset,
    copyPreset,
    getActiveBotPreset,
    saveCurrentPreset,
    setDatabase,
    setDatabaseLite,
    setPreset,
} = databaseModule
const { DBState } = storesModule as any

function makePreset(id: string, name: string) {
    return { ...createBotPresetTemplate(), id, name }
}

beforeEach(() => {
    const db: any = {
        botPresets: [
            makePreset('id-a', 'A'),
            makePreset('id-b', 'B'),
            makePreset('id-c', 'C'),
        ],
        activePromptPresetId: 'id-b',
    }
    setDatabase(db)
    vi.clearAllMocks()
})

describe('empty database initialization', () => {
    test('creates the root structures required by patch sync', () => {
        const db: any = {}

        setDatabase(db)

        expect(db.characters).toEqual([])
        expect(db.botPresets).toHaveLength(1)
        expect(db.botPresets[0].id).toEqual(expect.any(String))
        expect(db.modules).toEqual([])
        expect(db.personas).toHaveLength(1)
        expect(db.pluginCustomStorage).toEqual({})
    })

    test('preserves legacy fields except the retired model-registry notice snapshot', () => {
        const db: any = {
            additionalPrompt: { role: 'system', content: 'legacy prompt' },
            descriptionPrefix: 'legacy prefix',
            presetChain: ['legacy-preset'],
            promptPreprocess: { mode: 'legacy' },
            customModels: [{ id: 'xcustom:::legacy', opaque: true }],
            modelPresetLocalRegistryOnly: true,
            modelRegistrySeen: { legacy: 1 },
            useCustomModelRegistry: true,
            modelProfileRegistryBaseUrl: 'https://legacy.example',
            aiModel: 'legacy-main',
            subModel: 'legacy-sub',
            botPresets: [{
                ...makePreset('legacy-preset', 'Legacy'),
                promptPreprocess: { nested: true },
            }],
        }

        setDatabase(db)

        expect(db.additionalPrompt).toEqual({ role: 'system', content: 'legacy prompt' })
        expect(db.descriptionPrefix).toBe('legacy prefix')
        expect(db.presetChain).toEqual(['legacy-preset'])
        expect(db.promptPreprocess).toEqual({ mode: 'legacy' })
        expect(db.customModels).toEqual([{ id: 'xcustom:::legacy', opaque: true }])
        expect(db.modelPresetLocalRegistryOnly).toBe(true)
        expect(db.modelRegistrySeen).toBeUndefined()
        expect(db.useCustomModelRegistry).toBe(true)
        expect(db.modelProfileRegistryBaseUrl).toBe('https://legacy.example')
        expect(db.aiModel).toBe('legacy-main')
        expect(db.subModel).toBe('legacy-sub')
        expect(db.botPresets[0].promptPreprocess).toEqual({ nested: true })
    })
})

describe('createBotPresetTemplate', () => {
    test('creates independent presets with their own IDs', () => {
        const a = createBotPresetTemplate()
        const b = createBotPresetTemplate()
        expect(a.id).toBeTruthy()
        expect(a.id).not.toBe(b.id)
        a.formatingOrder.push('mutated' as never)
        expect(b.formatingOrder).not.toContain('mutated')
    })

    test('does not add legacy main or sub model fields to new prompt presets', () => {
        const preset = createBotPresetTemplate() as any
        expect(preset).not.toHaveProperty('aiModel')
        expect(preset).not.toHaveProperty('subModel')
    })
})

describe('legacy prompt-preset model fields', () => {
    test('does not apply main or sub model selection from a prompt preset', () => {
        const db: any = {}
        setDatabase(db)
        db.aiModel = 'current-main'
        db.subModel = 'current-sub'

        setPreset(db, {
            ...makePreset('legacy', 'Legacy'),
            aiModel: 'legacy-main',
            subModel: 'legacy-sub',
        } as any)

        expect(db.aiModel).toBe('current-main')
        expect(db.subModel).toBe('current-sub')
    })

    test('preserves unknown serialized fields without replacing their values', () => {
        const db: any = {
            botPresets: [{
                ...makePreset('legacy', 'Legacy'),
                aiModel: 'legacy-main',
                subModel: 'legacy-sub',
                futureField: { enabled: true },
            }],
            activePromptPresetId: 'legacy',
        }
        setDatabase(db)
        db.aiModel = 'current-main'
        db.subModel = 'current-sub'
        saveCurrentPreset()

        expect(db.botPresets[0].aiModel).toBe('legacy-main')
        expect(db.botPresets[0].subModel).toBe('legacy-sub')
        expect(db.botPresets[0].futureField).toEqual({ enabled: true })
    })
})

test('resets fields missing from an older prompt preset to defaults', () => {
    const db = DBState.db
    Object.assign(db, { temperature: 20, maxResponse: 999, top_k: 40, min_p: 0.1 })

    setPreset(db, { id: 'old', name: 'Old' } as databaseModule.botPreset)

    expect(db).toMatchObject({
        temperature: 80, maxResponse: 500, top_k: 0, min_p: 0,
    })
})

describe('active prompt preset IDs', () => {
    test('keeps the selected preset through reorder, edits, and duplication', () => {
        DBState.db.botPresets = [
            DBState.db.botPresets[2],
            DBState.db.botPresets[0],
            DBState.db.botPresets[1],
        ]
        DBState.db.mainPrompt = 'edited prompt for B'

        saveCurrentPreset()

        expect(DBState.db.activePromptPresetId).toBe('id-b')
        expect(getActiveBotPreset()?.id).toBe('id-b')
        expect(DBState.db.botPresets.find((preset: any) => preset.id === 'id-b').mainPrompt).toBe('edited prompt for B')
        expect(DBState.db.botPresets.find((preset: any) => preset.id === 'id-a').mainPrompt).not.toBe('edited prompt for B')

        const copyId = copyPreset(2)
        expect(copyId).toBeTruthy()
        expect(copyId).not.toBe('id-b')
        changeToPreset(copyId!)
        expect(DBState.db.activePromptPresetId).toBe(copyId)
        expect(DBState.db.mainPrompt).toBe('edited prompt for B')
    })

    test('skips saving when the selected preset was deleted', () => {
        const otherPresetsBefore = DBState.db.botPresets
            .filter((preset: any) => preset.id !== 'id-b')
            .map((preset: any) => ({ id: preset.id, mainPrompt: preset.mainPrompt }))
        DBState.db.botPresets = DBState.db.botPresets.filter((preset: any) => preset.id !== 'id-b')
        DBState.db.mainPrompt = 'orphaned root edit'

        saveCurrentPreset()

        expect(getActiveBotPreset()).toBeNull()
        expect(DBState.db.botPresets.map((preset: any) => ({ id: preset.id, mainPrompt: preset.mainPrompt })))
            .toEqual(otherPresetsBefore)
    })

    test('validates a target before saving and preserves edits when switching or reselecting', () => {
        const presetB = DBState.db.botPresets.find((preset: any) => preset.id === 'id-b')
        DBState.db.mainPrompt = 'edited prompt for B'

        changeToPreset('missing')
        expect(DBState.db.activePromptPresetId).toBe('id-b')
        expect(presetB.mainPrompt).not.toBe('edited prompt for B')

        changeToPreset('id-c')
        expect(DBState.db.activePromptPresetId).toBe('id-c')
        expect(DBState.db.botPresets.find((preset: any) => preset.id === 'id-b').mainPrompt).toBe('edited prompt for B')

        DBState.db.mainPrompt = 'edited prompt for C'
        changeToPreset('id-c')
        expect(DBState.db.activePromptPresetId).toBe('id-c')
        expect(DBState.db.mainPrompt).toBe('edited prompt for C')
        expect(DBState.db.botPresets.find((preset: any) => preset.id === 'id-c').mainPrompt).toBe('edited prompt for C')
    })
})

test('exports an edited preset snapshot without waiting for unrelated database saves', async () => {
    let finishEncoding!: (data: Uint8Array) => void
    vi.mocked(forageStorage.encodeFile).mockReturnValueOnce(new Promise(resolve => { finishEncoding = resolve }))
    DBState.db.mainPrompt = 'prompt at export'
    const pending = downloadPreset(1)
    expect(requestImmediateSave).not.toHaveBeenCalled()
    expect(downloadFile).not.toHaveBeenCalled()
    expect(notifySuccess).not.toHaveBeenCalled()

    DBState.db.botPresets = [DBState.db.botPresets[2], DBState.db.botPresets[0], DBState.db.botPresets[1]]
    DBState.db.mainPrompt = 'later edit'
    saveCurrentPreset()
    finishEncoding(Uint8Array.of(1, 2))
    await pending

    expect(forageStorage.encodeFile).toHaveBeenCalledWith('preset', expect.objectContaining({
        id: 'id-b', name: 'B', mainPrompt: 'prompt at export',
    }))
    expect(downloadFile).toHaveBeenCalledWith('B_preset.risup', Uint8Array.of(1, 2))
    expect(notifySuccess).toHaveBeenCalledOnce()
    expect(getActiveBotPreset()?.mainPrompt).toBe('later edit')
})

test.each(['encoding', 'download'])('does not report export success after a failed %s', async (stage) => {
    const error = new Error('Export failed')
    if (stage === 'encoding') vi.mocked(forageStorage.encodeFile).mockRejectedValueOnce(error)
    else vi.mocked(downloadFile).mockRejectedValueOnce(error)

    await expect(downloadPreset(1)).rejects.toThrow('Export failed')
    expect(notifySuccess).not.toHaveBeenCalled()
    if (stage === 'encoding') expect(downloadFile).not.toHaveBeenCalled()
})

describe('prompt preset Hypa integration', () => {
    function setup() {
        const db: any = {}
        setDatabase(db)
        db.hypaV3Presets = [
            { name: 'Default' }, { name: 'Story memory' }, { name: 'Story memory' },
        ]
        db.hypaV3PresetId = 0
        return db
    }

    test('persists the link and selects the first matching memory preset when switching back', () => {
        const db = setup()
        db.hypaPresetIntegration = 'Story memory'
        saveCurrentPreset()
        const saved = structuredClone(db.botPresets.find((preset: any) => preset.id === db.activePromptPresetId))
        expect(saved.hypaPresetIntegration).toBe('Story memory')

        setPreset(db, { ...makePreset('other', 'Other'), hypaPresetIntegration: 'Default' })
        expect(db.hypaV3PresetId).toBe(0)
        setPreset(db, saved)
        expect(db.hypaV3PresetId).toBe(1)
    })

    test.each(['', 'Missing', 'story memory', ' Story memory', undefined])(
        'keeps the selected memory preset for an empty or unmatched link (%s)', (name) => {
            const db = setup()
            db.hypaV3PresetId = 1
            db.hypaPresetIntegration = 'Default'
            setPreset(db, { ...makePreset('other', 'Other'), hypaPresetIntegration: name })
            expect(db.hypaV3PresetId).toBe(1)
            expect(db.hypaPresetIntegration).toBe(name ?? '')
        },
    )

    test('applies an edited name without enabling memory', () => {
        const db = setup()
        db.hypaV3 = false
        db.hypaPresetIntegration = 'Story memory'
        applyHypaPresetIntegration(db)
        expect(db.hypaV3PresetId).toBe(1)
        expect(db.hypaV3).toBe(false)
    })
})

describe('prompt preset selection normalization', () => {
    test.each([
        { kind: 'full', install: setDatabase },
        { kind: 'lite', install: setDatabaseLite },
    ])('$kind install normalizes absent, empty, and dangling selection IDs', ({ install }) => {
        const makeDatabase = (selection?: string) => ({
            botPresets: [makePreset('id-a', 'A'), makePreset('id-b', 'B')],
            ...(selection === undefined ? {} : { activePromptPresetId: selection }),
        }) as any

        const missingSelection = makeDatabase()
        missingSelection.botPresetsId = 1
        install(missingSelection)
        expect(missingSelection.activePromptPresetId).toBe('id-a')
        expect(missingSelection).not.toHaveProperty('botPresetsId')

        const noSelection = makeDatabase('')
        install(noSelection)
        expect(noSelection.activePromptPresetId).toBe('')

        const danglingSelection = makeDatabase('deleted-id')
        install(danglingSelection)
        expect(danglingSelection.activePromptPresetId).toBe('')
        expect(danglingSelection.botPresets.map((preset: any) => preset.id)).toEqual(['id-a', 'id-b'])
    })
})
