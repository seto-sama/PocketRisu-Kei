import { beforeEach, describe, expect, test, vi } from 'vitest'
import { setDatabase, type Database } from './database.svelte'
import { isSupportedPromptPresetJSON, readPromptPresetFiles } from '../preset/presetFiles'
import { DBState } from '../stores.svelte'

const { decodeFile } = vi.hoisted(() => ({
    decodeFile: vi.fn(async (_format: string, data: Uint8Array) => JSON.parse(new TextDecoder().decode(data))),
}))

vi.mock('../stores.svelte', () => ({
    DBState: { db: {} as any },
    selIdState: { selId: -1 },
}))

vi.mock('../globalApi.svelte', () => ({
    forageStorage: { realStorage: null, decodeFile },
    downloadFile: () => {},
    saveAsset: async () => '',
}))

vi.mock('./autoStorage', () => ({ forageStorage: { realStorage: null } }))
vi.mock('../alert.svelte', () => ({ notifySuccess: () => {}, alertError: () => {} }))
vi.mock('../../lang', () => ({ language: {}, changeLanguage: () => {} }))

function makeLegacyDatabase(promptTemplate: null | undefined) {
    return {
        mainPrompt: 'Legacy main',
        jailbreak: 'Legacy jailbreak',
        globalNote: 'Legacy global note',
        formatingOrder: ['main', 'jailbreak', 'globalNote'],
        promptTemplate,
        botPresets: [],
    } as any
}

const migratedLegacyTextItems = [
    { type: 'plain', type2: 'main', text: 'Legacy main', role: 'system' },
    { type: 'jailbreak', type2: 'normal', text: 'Legacy jailbreak', role: 'system' },
    { type: 'plain', type2: 'globalNote', text: 'Legacy global note', role: 'system' },
]

beforeEach(() => {
    DBState.db = { botPresets: [] } as unknown as Database
})

describe('legacy prompt template migration', () => {
    test.each([
        ['undefined', undefined],
        ['null', null],
    ])('materializes %s promptTemplate from legacy prompt fields', (_, promptTemplate) => {
        const database = makeLegacyDatabase(promptTemplate)

        setDatabase(database)

        expect(database.promptTemplate).toEqual(migratedLegacyTextItems)
    })

    test('preserves an explicitly empty prompt template', () => {
        const database = {
            ...makeLegacyDatabase(undefined),
            promptTemplate: [],
            botPresets: [
                {
                    id: 'explicit-empty',
                    mainPrompt: 'Preset legacy main',
                    jailbreak: 'Preset legacy jailbreak',
                    globalNote: 'Preset legacy global note',
                    formatingOrder: ['main', 'jailbreak', 'globalNote'],
                    promptTemplate: [],
                },
            ],
        } as any

        setDatabase(database)

        expect(database.promptTemplate).toEqual([])
        expect(database.botPresets[0].promptTemplate).toEqual([])
    })

    test('preserves legacy format order and maps legacy roles', () => {
        const database = {
            mainPrompt: '@@user\nUser main\n@@assistant\nAssistant main',
            jailbreak: '@@system\nSystem jailbreak',
            globalNote: '@@assistant\nAssistant note',
            formatingOrder: ['globalNote', 'description', 'main', 'chats', 'lastChat', 'jailbreak', 'postEverything'],
            promptTemplate: null,
            botPresets: [],
        } as any

        setDatabase(database)

        expect(database.promptTemplate).toEqual([
            { type: 'plain', type2: 'globalNote', text: 'Assistant note', role: 'bot' },
            { type: 'description' },
            { type: 'plain', type2: 'main', text: 'User main', role: 'user' },
            { type: 'plain', type2: 'main', text: 'Assistant main', role: 'bot' },
            { type: 'chat', rangeStart: 0, rangeEnd: -1 },
            { type: 'chat', rangeStart: -1, rangeEnd: 'end' },
            { type: 'jailbreak', type2: 'normal', text: 'System jailbreak', role: 'system' },
            { type: 'postEverything' },
        ])
    })

    test('turns upstream CoT blocks into plain prompts', () => {
        const cotBlock = () => ({ type: 'cot', type2: 'normal', text: 'Think first', role: 'assistant' })
        const database = {
            ...makeLegacyDatabase(undefined),
            promptTemplate: [cotBlock(), { ...cotBlock(), name: 'Named' }],
            botPresets: [{ id: 'saved', promptTemplate: [cotBlock()] }],
        } as any

        setDatabase(database)

        const plain = { type: 'plain', type2: 'normal', text: 'Think first', role: 'bot', name: 'CoT' }
        expect(database.promptTemplate).toEqual([plain, { ...plain, name: 'Named' }])
        expect(database.botPresets[0].promptTemplate).toEqual([plain])
    })

    test('migrates an imported legacy JSON preset that omitted promptTemplate', async () => {
        const importedPreset = {
            name: 'Imported legacy preset',
            mainPrompt: '@@user\nImported main',
            jailbreak: 'Imported jailbreak',
            globalNote: '@@assistant\nImported note',
            formatingOrder: ['jailbreak', 'main', 'globalNote'],
        }

        const preset = await readPromptPresetFiles([
            {
                name: 'legacy.json',
                data: new TextEncoder().encode(JSON.stringify(importedPreset)),
            },
        ])

        expect(preset.promptTemplate).toEqual([
            { type: 'jailbreak', type2: 'normal', text: 'Imported jailbreak', role: 'system' },
            { type: 'plain', type2: 'main', text: 'Imported main', role: 'user' },
            { type: 'plain', type2: 'globalNote', text: 'Imported note', role: 'bot' },
        ])
    })
})

test('keeps only current prompt preset fields on import', async () => {
    const preset = await readPromptPresetFiles([
        {
            name: 'preset.risup',
            data: new TextEncoder().encode(
                JSON.stringify({ name: 'Imported', image: 'preset-image', folderId: 'folder', chainOfThought: true }),
            ),
        },
    ])

    expect(preset).toMatchObject({ name: 'Imported', image: 'preset-image', tagIds: ['folder'] })
    expect(preset).not.toHaveProperty('chainOfThought')
})

describe('external prompt preset import', () => {
    test.each([
        ['Risu', { name: 'Risu preset', promptTemplate: [] }],
        [
            'SillyTavern chat completion',
            {
                chat_completion_source: 'openai',
                prompts: [],
                prompt_order: [],
            },
        ],
        ['parameter', { temp: 0.7, rep_pen: 1, min_length: 1 }],
    ])('recognizes supported %s JSON', async (_name, preset) => {
        expect(await isSupportedPromptPresetJSON(JSON.stringify(preset))).toBe(true)
    })

    test.each([
        ['unrelated object', JSON.stringify({ name: 'not a prompt preset' })],
        ['malformed JSON', '{"prompts":'],
    ])('rejects %s', async (_name, content) => {
        expect(await isSupportedPromptPresetJSON(content)).toBe(false)
    })

    test('converts a SillyTavern chat completion preset', async () => {
        const importedPreset = {
            name: 'ST preset',
            chat_completion_source: 'openai',
            temperature: 0.55,
            prompts: [
                {
                    identifier: 'main',
                    content: 'Imported system prompt',
                    role: 'assistant',
                },
            ],
            prompt_order: [
                {
                    order: [{ identifier: 'main', enabled: true }],
                },
            ],
        }

        const preset = await readPromptPresetFiles([
            {
                name: 'st-chat.json',
                data: new TextEncoder().encode(JSON.stringify(importedPreset)),
            },
        ])

        expect(preset).toMatchObject({
            name: 'ST preset',
            promptTemplate: [
                {
                    type: 'plain',
                    type2: 'main',
                    text: 'Imported system prompt',
                    role: 'bot',
                },
            ],
        })
        expect(preset.temperature).toBeCloseTo(55)
    })
})
