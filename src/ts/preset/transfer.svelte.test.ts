import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultColorScheme } from '../../../server/utils/colorScheme.js'

vi.mock('../stores.svelte', () => ({ DBState: { db: {} }, selIdState: { selId: -1 } }))
const { forageStorage, assets, savedAssets } = vi.hoisted(() => {
    // Tag encrypted formats so round trips cannot hide a mismatched codec.
    const forageStorage = {
        realStorage: null,
        encodeFile: vi.fn(async (format: string, value: unknown) => new TextEncoder().encode(
            format === 'json' ? JSON.stringify(value, null, 2) : JSON.stringify({ format, value }),
        )),
        decodeFile: vi.fn(async (format: string, data: Uint8Array) => {
            const file = JSON.parse(new TextDecoder().decode(data))
            if (format === 'json') return file
            if (file?.format !== format) throw new Error(`Invalid ${format} file`)
            return file.value
        }),
    }
    return { forageStorage, assets: new Map<string, Uint8Array>(), savedAssets: new Map<string, Uint8Array>() }
})
vi.mock('../globalApi.svelte', () => ({
    forageStorage,
    requestImmediateSave: vi.fn(async () => {}),
    readImage: vi.fn(async (path: string) => assets.get(path)),
    saveAsset: vi.fn(async (data: Uint8Array, _id: string, name: string) => {
        const path = `assets/imported-${name}`
        savedAssets.set(path, data)
        return path
    }),
}))
vi.mock('../storage/autoStorage', () => ({ forageStorage }))
vi.mock('../download', async importOriginal => ({ ...await importOriginal<object>(), downloadFile: vi.fn(async () => {}) }))
vi.mock('../alert.svelte', () => ({ notifySuccess: vi.fn(), notifyError: vi.fn(), alertError: vi.fn(), alertConfirm: async () => true, alertWait: () => {} }))
vi.mock('../../lang', () => ({ language: { invalidPresetFile: 'invalid preset', imageReferencePresetNew: 'New' }, changeLanguage: () => {} }))
vi.mock('../process/request/modelPresetBinding', () => ({ resolveChatMaxResponseTokens: vi.fn(() => 777) }))

const { DBState } = await import('../stores.svelte')
const { downloadFile } = await import('../download')
const { alertError, notifySuccess } = await import('../alert.svelte')
const { exportPreset, importPresets } = await import('./transfer')
const { presetTemplate, themePresetTemplate } = await import('../storage/database.svelte')
const { createTranslatorPreset } = await import('../translator/presets')
const { createHypaV3Preset } = await import('../process/memory/hypav3Preset')
const { IMAGE_STYLE_PRESET_MODULE_NAMESPACE, listImageStylePresets } = await import('../imageGeneration/stylePresets')
type Kind = Parameters<typeof exportPreset>[0]

const imageSettings = {
    sdProvider: 'novelai', NAIApiKey: 'secret-key', imageApiKeyRefs: { novelai: 'secret-ref' },
    NAIImgModel: 'model', NAIImgConfig: { width: 832, height: 1216 }, NAIImgSizePreset: 'custom', NAIImgOrientation: 'portrait',
    animaArtistTagCompatibility: false, comfyUiUrl: 'http://comfy', comfyConfig: { workflow: '{}', timeout: 30 },
}
const styleContent = 'Lead in\n\n[Binding]\ngen-1\n\n[Positive]\nsoft light\n\n[Negative]\nblurry'

interface Case {
    seed: () => Record<string, unknown>
    list: (db: any) => any[]
    expected: (original: any) => unknown
    extra?: (file: string) => void
}

const cases: Record<Kind, Case> = {
    theme: {
        seed: () => ({
            themePresetsId: 99,
            themePresets: [{ ...structuredClone(themePresetTemplate), id: 't1', name: 'Theme', tagIds: ['tag'], customBackground: 'bg.png', colorScheme: { ...defaultColorScheme, lightbg: '#123456' } }],
        }),
        list: db => db.themePresets,
        expected: original => ({ name: original.name, tagIds: original.tagIds, customBackground: '', colorScheme: { lightbg: '#123456' } }),
        extra: file => expect(JSON.parse(file).colorScheme.bgcolor).toBe('#123456'),
    },
    prompt: {
        seed: () => ({ activePromptPresetId: 'none', botPresets: [{ ...structuredClone(presetTemplate), id: 'p1', name: 'Prompt', mainPrompt: 'main text' }] }),
        list: db => db.botPresets,
        expected: original => ({ name: original.name, mainPrompt: original.mainPrompt }),
    },
    toggle: {
        seed: () => ({ togglePresets: [{ name: 'Toggle', values: { mood: '1' }, promptPresetName: 'Prompt' }] }),
        list: db => db.togglePresets,
        expected: original => original,
    },
    translator: {
        seed: () => ({ translatorPresetId: 0, translatorPresets: [Object.assign(createTranslatorPreset('Translator', { prompt: 'into {{slot}}', tagIds: ['tag'] }), { maxResponse: 256 })] }),
        list: db => db.translatorPresets,
        expected: original => ({ name: original.name, prompt: original.prompt, tagIds: original.tagIds, maxResponse: 777 }),
        extra: file => expect(JSON.parse(file).value).not.toHaveProperty('id'),
    },
    hypaV3: {
        seed: () => ({ hypaV3PresetId: 0, hypaV3Presets: [{ ...createHypaV3Preset('Hypa', { maxChatsPerSummary: 9 }), tagIds: ['tag'] }] }),
        list: db => db.hypaV3Presets,
        expected: original => ({ name: original.name, settings: original.settings, tagIds: original.tagIds }),
    },
    imageGeneration: {
        seed: () => ({ imageGenerationPresetId: 0, imageGenerationPresets: [{ id: 'g1', name: 'Generation', tagIds: ['tag'], settings: structuredClone(imageSettings) }] }),
        list: db => db.imageGenerationPresets,
        // keys are not in the file; the import takes them from the current preset
        expected: original => ({ name: original.name, tagIds: original.tagIds, settings: original.settings }),
        extra: file => {
            expect(file).not.toContain('secret-key')
            expect(file).not.toContain('secret-ref')
        },
    },
    imageReference: {
        seed: () => {
            assets.set('assets/ref.png', Uint8Array.of(1, 2, 3))
            return {
                imageReferencePresetIds: [],
                imageReferencePresets: [{ id: 'r1', name: 'Reference', mode: 'reference', vibeReferences: [], preciseReferences: [{ id: 'pr1', image: 'assets/ref.png', type: 'character', strength: 1, fidelity: 0.5 }] }],
            }
        },
        list: db => db.imageReferencePresets,
        expected: original => ({ name: original.name, mode: original.mode, preciseReferences: [{ ...original.preciseReferences[0], image: 'assets/imported-ref.png' }] }),
        extra: () => expect(savedAssets.get('assets/imported-ref.png')).toEqual(Uint8Array.of(1, 2, 3)),
    },
    imageStyle: {
        seed: () => ({
            imageStylePresetOrder: [],
            modules: [{ id: 'm1', name: 'Styles', namespace: IMAGE_STYLE_PRESET_MODULE_NAMESPACE, lorebook: [{ key: '', secondkey: 's1', insertorder: 1000, comment: '프리셋 Watercolor', content: styleContent, mode: 'normal', alwaysActive: false, selective: false, useRegex: false }] }],
        }),
        list: db => listImageStylePresets(db),
        expected: original => ({ name: original.name, content: original.content }),
    },
}

// the app's DBState.db is a deep $state proxy, which structuredClone cannot copy
function reactive<T>(value: T): T {
    const state = $state({ value })
    return state.value
}

function fileOf(call: unknown[]) {
    const [name, data] = call as [string, string | Uint8Array]
    return { name, data: typeof data === 'string' ? new TextEncoder().encode(data) : data }
}

beforeEach(() => {
    vi.clearAllMocks()
    assets.clear()
    savedAssets.clear()
})

describe('preset transfer', () => {
    it.each(Object.keys(cases) as Kind[])('%s: an exported file imports back as a new preset without touching the source', async kind => {
        const { seed, list, expected, extra } = cases[kind]
        DBState.db = reactive(seed()) as any
        const before = $state.snapshot(list(DBState.db))

        await exportPreset(kind, 0)
        expect(list(DBState.db)).toEqual(before)
        const file = fileOf(vi.mocked(downloadFile).mock.calls[0])

        const imported = await importPresets(kind, [file])
        const items = list(DBState.db)
        expect(items).toHaveLength(before.length + 1)
        expect(items.at(-1)).toMatchObject(expected(before[0]) as object)
        expect(imported).toEqual(items.at(-1))
        if ('id' in before[0]) expect(items.at(-1).id).not.toBe(before[0].id)
        extra?.(new TextDecoder().decode(file.data))
    })

    it.each(Object.keys(cases) as Kind[])('%s: rejects an unrelated file and leaves the presets alone', async kind => {
        const { seed, list } = cases[kind]
        DBState.db = reactive(seed()) as any
        const before = $state.snapshot(list(DBState.db))

        await exportPreset(kind, 0)
        const { name } = fileOf(vi.mocked(downloadFile).mock.calls[0])
        vi.mocked(notifySuccess).mockClear()
        expect(await importPresets(kind, [{ name, data: new TextEncoder().encode('{}') }])).toBeUndefined()

        expect(alertError).toHaveBeenCalledWith(expect.any(Error))
        expect(notifySuccess).not.toHaveBeenCalled()
        expect(list(DBState.db)).toEqual(before)
    })

    it.each(['encoding', 'download'])('alerts instead of reporting success after a failed %s', async stage => {
        DBState.db = reactive(cases.prompt.seed()) as any
        const error = new Error(`${stage} failed`)
        if (stage === 'encoding') forageStorage.encodeFile.mockRejectedValueOnce(error)
        else vi.mocked(downloadFile).mockRejectedValueOnce(error)

        await exportPreset('prompt', 0)

        expect(alertError).toHaveBeenCalledWith(error)
        expect(notifySuccess).not.toHaveBeenCalled()
    })
})
