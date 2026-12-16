import type { Database } from '../../storage/database.svelte'
import type { ModelPreset } from '../../preset/types'
import { describe, expect, test, beforeEach, vi } from 'vitest'

// Mock only getDatabase to stay off the big import graph.
let mockDb: Partial<Omit<Database, 'modelPresets'>> & { modelPresets: Pick<ModelPreset, 'id' | 'name'>[] }
vi.mock('src/ts/storage/database.svelte', () => ({
    getDatabase: () => mockDb,
}))

import {
    resolveChatModelBinding,
    resolveChatMaxContextTokens,
    resolvePresetMaxOutputTokens,
    resolveChatMaxResponseTokens,
    applyPromptPresetParams,
} from './modelPresetBinding'
import { emptyModelBinding } from 'src/ts/preset/types'

const PRESET = { id: 'p-main', name: 'Main' }

function bindingWith(main?: string) {
    const b = emptyModelBinding()
    if (main !== undefined) b.main = main
    return b
}

beforeEach(() => {
    mockDb = {
        modelPresets: [PRESET],
        defaultModelBinding: undefined,
    }
})

describe('resolveChatModelBinding — model-preset-only mode', () => {
    test.each(['model', 'submodel', 'memory'] as const)(
        'uses the global %s binding while hidden and restores the saved chat binding when shown',
        mode => {
            const globalPreset = { id: 'p-global', name: 'Global' }
            mockDb.modelPresets.push(globalPreset)
            const chat = {
                modelBinding: {
                    main: 'p-main',
                    sub: 'p-main',
                    separateAux: true,
                    aux: { memory: 'p-main', translate: 'p-main', otherAx: 'p-main' },
                },
            }
            mockDb.defaultModelBinding = {
                main: 'p-global',
                sub: 'p-global',
                separateAux: true,
                aux: { memory: 'p-global', translate: 'p-global', otherAx: 'p-global' },
            }
            const savedBinding = structuredClone(chat.modelBinding)
            mockDb.showModelInSidebar = false
            expect(resolveChatModelBinding(chat, mode)).toEqual({ kind: 'modelPreset', preset: globalPreset })
            expect(chat.modelBinding).toEqual(savedBinding)

            mockDb.showModelInSidebar = true
            expect(resolveChatModelBinding(chat, mode)).toEqual({ kind: 'modelPreset', preset: PRESET })
        },
    )

    test('does not fall back to the hidden chat binding when the global binding is unset', () => {
        mockDb.showModelInSidebar = false
        const chat = { modelBinding: bindingWith('p-main') }
        expect(resolveChatModelBinding(chat, 'model')).toEqual({ kind: 'block', reason: 'main-unset' })
    })

    test('uses the global sub slot when separate auxiliary bindings are off', () => {
        mockDb.showModelInSidebar = false
        mockDb.defaultModelBinding = { ...emptyModelBinding(), sub: 'p-main' }
        const chat = { modelBinding: bindingWith('missing') }
        expect(resolveChatModelBinding(chat, 'translate')).toEqual({ kind: 'modelPreset', preset: PRESET })
    })

    test('a chat without its own binding resolves through the global default', () => {
        mockDb.defaultModelBinding = bindingWith('p-main')
        const chat = { modelBinding: undefined }
        expect(resolveChatModelBinding(chat, 'model')).toEqual({ kind: 'modelPreset', preset: PRESET })
    })

    test('blocks when neither the chat nor the global default has a binding', () => {
        const chat = { modelBinding: undefined }
        expect(resolveChatModelBinding(chat, 'model')).toEqual({ kind: 'block', reason: 'main-unset' })
    })
})

describe('resolveChatModelBinding — per-module override', () => {
    const MODULE_PRESET = { id: 'p-module', name: 'Module' }
    const chat = { modelBinding: bindingWith('p-main') }

    beforeEach(() => {
        mockDb.modelPresets = [PRESET, MODULE_PRESET]
        mockDb.moduleModelBindings = { 'module-1': 'p-module' }
    })

    test('uses the preset assigned to the requesting module', () => {
        expect(resolveChatModelBinding(chat, 'model', 'module-1')).toEqual({
            kind: 'modelPreset',
            preset: MODULE_PRESET,
        })
    })

    test('falls through when the assigned preset was deleted', () => {
        mockDb.moduleModelBindings = { 'module-1': 'missing' }
        expect(resolveChatModelBinding(chat, 'model', 'module-1')).toEqual({ kind: 'modelPreset', preset: PRESET })
    })

    test('does not affect requests without a module owner', () => {
        expect(resolveChatModelBinding(chat, 'model')).toEqual({ kind: 'modelPreset', preset: PRESET })
    })
})

describe('resolveChatModelBinding — one-request override', () => {
    const OVERRIDE_PRESET = { id: 'p-override', name: 'Override' }
    const chat = { modelBinding: bindingWith('p-main') }

    beforeEach(() => {
        mockDb.modelPresets = [PRESET, OVERRIDE_PRESET]
    })

    test('uses the explicitly requested preset without changing the chat binding', () => {
        expect(resolveChatModelBinding(chat, 'translate', undefined, 'p-override')).toEqual({
            kind: 'modelPreset',
            preset: OVERRIDE_PRESET,
        })
        expect(chat.modelBinding.main).toBe('p-main')
    })

    test('blocks a dangling explicit override instead of silently using another model', () => {
        expect(resolveChatModelBinding(chat, 'translate', undefined, 'missing')).toEqual({
            kind: 'block',
            reason: 'sub-unset',
        })
    })
})

function presetWith(
    opts: {
        schema?: unknown[]
        userValues?: ModelPreset['userValues']
        defaults?: Record<string, unknown>
        maxContext?: number
        contextWindowTokens?: number
    } = {},
) {
    return {
        id: 'p-main',
        name: 'Main',
        maxContext: opts.maxContext,
        profileSnapshot: {
            schema: opts.schema ?? [],
            defaults: opts.defaults,
            limits: opts.contextWindowTokens ? { contextWindowTokens: opts.contextWindowTokens } : undefined,
        },
        userValues: opts.userValues ?? {},
    } as ModelPreset
}

describe('resolveChatMaxContextTokens — input budget comes from the bound preset', () => {
    const chat = { modelBinding: bindingWith('p-main') }

    test('uses the preset input budget independently from output settings', () => {
        mockDb.maxContext = 4096
        mockDb.maxResponse = 65535
        mockDb.modelPresets = [presetWith({ maxContext: 32_000 })]
        expect(resolveChatMaxContextTokens(chat)).toBe(32_000)
    })

    test('clamps the configured budget to the model context window', () => {
        mockDb.modelPresets = [presetWith({ maxContext: 64_000, contextWindowTokens: 16_000 })]
        expect(resolveChatMaxContextTokens(chat)).toBe(16_000)
    })

    test('uses the model-preset default before the built-in fallback', () => {
        mockDb.modelPresetDefaultMaxContext = 24_000
        mockDb.modelPresets = [presetWith()]
        expect(resolveChatMaxContextTokens(chat)).toBe(24_000)
    })

    test('uses the prompt-preset budget only when explicitly preferred', () => {
        mockDb.maxContext = 8192
        mockDb.modelPresetPromptPresetFirst = true
        mockDb.modelPresets = [presetWith({ maxContext: 32_000 })]
        expect(resolveChatMaxContextTokens(chat)).toBe(8192)
    })
})

describe('resolvePresetMaxOutputTokens — output cap comes from the preset, not db.maxResponse', () => {
    test('reads the userValue of the field that maps to body.max_tokens', () => {
        const preset = presetWith({
            schema: [{ key: 'max_tokens', default: 4096, mapsTo: { target: 'body', path: 'max_tokens' } }],
            userValues: { max_tokens: 8192 },
        })
        expect(resolvePresetMaxOutputTokens(preset)).toBe(8192)
    })

    test('falls back to the schema default when the user left the field unset', () => {
        const preset = presetWith({
            schema: [{ key: 'max_tokens', default: 4096, mapsTo: { target: 'body', path: 'max_tokens' } }],
        })
        expect(resolvePresetMaxOutputTokens(preset)).toBe(4096)
    })

    test('matches Gemini-native maxOutputTokens via its nested body path', () => {
        const preset = presetWith({
            schema: [{ key: 'maxOutputTokens', mapsTo: { target: 'body', path: 'generationConfig.maxOutputTokens' } }],
            userValues: { maxOutputTokens: 2048 },
        })
        expect(resolvePresetMaxOutputTokens(preset)).toBe(2048)
    })

    test('uses semantic metadata for Bedrock inferenceConfig.maxTokens', () => {
        const preset = presetWith({
            schema: [
                {
                    key: 'outputCap',
                    semantic: 'maxOutputTokens',
                    mapsTo: { target: 'body', path: 'inferenceConfig.maxTokens' },
                },
            ],
            defaults: { inferenceConfig: { maxTokens: 3072 } },
        })
        expect(resolvePresetMaxOutputTokens(preset)).toBe(3072)
    })

    test('keeps legacy Bedrock maxTokens snapshots working without semantic metadata', () => {
        const preset = presetWith({
            schema: [
                {
                    key: 'maxTokens',
                    mapsTo: { target: 'body', path: 'inferenceConfig.maxTokens' },
                },
            ],
            userValues: { maxTokens: 6144 },
        })
        expect(resolvePresetMaxOutputTokens(preset)).toBe(6144)
    })

    test('treats declared semantic metadata as authoritative over a legacy-looking key', () => {
        const preset = presetWith({
            schema: [
                {
                    key: 'max_tokens',
                    semantic: 'temperature',
                    mapsTo: { target: 'body', path: 'temperature' },
                },
            ],
            userValues: { max_tokens: 4096 },
            defaults: { max_tokens: 2048 },
        })
        expect(resolvePresetMaxOutputTokens(preset)).toBeUndefined()
    })

    test('returns undefined when no output-token field is declared', () => {
        const preset = presetWith({
            schema: [{ key: 'temperature', mapsTo: { target: 'body', path: 'temperature' } }],
        })
        expect(resolvePresetMaxOutputTokens(preset)).toBeUndefined()
    })

    test('ignores a non-positive or non-numeric value (falls through to undefined)', () => {
        const preset = presetWith({
            schema: [{ key: 'max_tokens', default: 4096, mapsTo: { target: 'body', path: 'max_tokens' } }],
            userValues: { max_tokens: 0 },
        })
        expect(resolvePresetMaxOutputTokens(preset)).toBeUndefined()
    })

    test('legacy snapshot: schema has no output field but defaults carries it (Anthropic 4096)', () => {
        // Snapshotted before the schema gained max_tokens; the cap lives only in profileSnapshot.defaults.
        const preset = presetWith({
            schema: [{ key: 'apiKey', mapsTo: { target: 'auth', path: 'apiKey' } }],
            defaults: { max_tokens: 4096 },
        })
        expect(resolvePresetMaxOutputTokens(preset)).toBe(4096)
    })

    test('schema output field with no default/userValue falls through to defaults', () => {
        const preset = presetWith({
            schema: [{ key: 'max_tokens', mapsTo: { target: 'body', path: 'max_tokens' } }],
            defaults: { max_tokens: 8192 },
        })
        expect(resolvePresetMaxOutputTokens(preset)).toBe(8192)
    })

    test('defaults fallback resolves a nested Gemini path declared by the schema', () => {
        const preset = presetWith({
            schema: [{ key: 'maxOutputTokens', mapsTo: { target: 'body', path: 'generationConfig.maxOutputTokens' } }],
            defaults: { generationConfig: { maxOutputTokens: 2048 } },
        })
        expect(resolvePresetMaxOutputTokens(preset)).toBe(2048)
    })

    test('user-set value still wins over defaults', () => {
        const preset = presetWith({
            schema: [{ key: 'max_tokens', default: 4096, mapsTo: { target: 'body', path: 'max_tokens' } }],
            userValues: { max_tokens: 16000 },
            defaults: { max_tokens: 4096 },
        })
        expect(resolvePresetMaxOutputTokens(preset)).toBe(16000)
    })
})

describe('resolveChatMaxResponseTokens — output limit comes from the bound preset', () => {
    test('an unresolved binding falls back to the global db.maxResponse', () => {
        mockDb.maxResponse = 300
        const chat = { modelBinding: undefined }
        expect(resolveChatMaxResponseTokens(chat)).toBe(300)
    })

    test('preset chat uses the preset output cap instead of db.maxResponse', () => {
        // A shared prompt preset left a high db.maxResponse; the preset's 8192 must win.
        mockDb.maxResponse = 65535
        mockDb.modelPresets = [
            presetWith({
                schema: [{ key: 'max_tokens', default: 4096, mapsTo: { target: 'body', path: 'max_tokens' } }],
                userValues: { max_tokens: 8192 },
            }),
        ]
        const chat = { modelBinding: bindingWith('p-main') }
        expect(resolveChatMaxResponseTokens(chat)).toBe(8192)
    })

    test('preset with no output-token field falls back to db.maxResponse', () => {
        mockDb.maxResponse = 500
        mockDb.modelPresets = [presetWith()]
        const chat = { modelBinding: bindingWith('p-main') }
        expect(resolveChatMaxResponseTokens(chat)).toBe(500)
    })

    test('translate requests ignore the prompt-preset limit that only main requests use', () => {
        mockDb.maxResponse = 128
        mockDb.modelPresetPromptPresetFirst = true
        mockDb.modelPresets = [
            presetWith({
                schema: [{ key: 'max_tokens', default: 4096, mapsTo: { target: 'body', path: 'max_tokens' } }],
                userValues: { max_tokens: 8192 },
            }),
        ]
        const chat = { modelBinding: { ...bindingWith('p-main'), sub: 'p-main' } }
        expect(resolveChatMaxResponseTokens(chat, 'translate')).toBe(8192)
        expect(resolveChatMaxResponseTokens(chat)).toBe(128)
    })
})

describe('applyPromptPresetParams — prompt-preset sampling override', () => {
    const SAMPLING_SCHEMA = [
        { key: 'temperature', default: 0.7, mapsTo: { target: 'body', path: 'temperature' } },
        { key: 'top_p', default: 1, mapsTo: { target: 'body', path: 'top_p' } },
        { key: 'max_tokens', default: 4096, mapsTo: { target: 'body', path: 'max_tokens' } },
    ]

    beforeEach(() => {
        // Mirrored into db.* by setPreset, in hundredths.
        mockDb.temperature = 80
        mockDb.top_p = 0.9
        mockDb.top_k = 40
        mockDb.frequencyPenalty = 50
        mockDb.PresensePenalty = -1000 // slider disabled
        mockDb.maxResponse = 65535
    })

    const onChat = { usePromptPresetParams: true }

    test('identity when the chat did not opt in', () => {
        const preset = presetWith({ schema: SAMPLING_SCHEMA })
        expect(applyPromptPresetParams(preset, { usePromptPresetParams: false }, 'model')).toBe(preset)
        expect(applyPromptPresetParams(preset, {}, 'model')).toBe(preset)
        expect(applyPromptPresetParams(preset, undefined, 'model')).toBe(preset)
    })

    test('global preference overrides the per-chat opt-in', () => {
        mockDb.modelPresetPromptParamsFirst = true
        const preset = presetWith({
            schema: SAMPLING_SCHEMA,
            userValues: { temperature: 0.2 },
        })
        const out = applyPromptPresetParams(preset, { usePromptPresetParams: false }, 'model')
        expect(out.userValues.temperature).toBe(0.8)
        expect(out.userValues.top_p).toBe(0.9)
    })

    test('global prompt-parameter priority is also limited to the main model', () => {
        mockDb.modelPresetPromptParamsFirst = true
        const preset = presetWith({ schema: SAMPLING_SCHEMA })
        expect(applyPromptPresetParams(preset, onChat, 'submodel')).toBe(preset)
    })

    test('injects normalized sampling values over userValues without mutating the stored preset', () => {
        const preset = presetWith({
            schema: SAMPLING_SCHEMA,
            userValues: { temperature: 0.2, apiKey: 'k' },
        })
        const out = applyPromptPresetParams(preset, onChat, 'model')
        expect(out).not.toBe(preset)
        expect(out.userValues.temperature).toBe(0.8) // beats the editor's 0.2
        expect(out.userValues.top_p).toBe(0.9)
        expect(out.userValues.apiKey).toBe('k')
        expect(preset.userValues).toEqual({ temperature: 0.2, apiKey: 'k' })
    })

    test('schema-gated: params the profile does not declare are not injected (top_k), and output caps never are', () => {
        const preset = presetWith({ schema: SAMPLING_SCHEMA })
        const out = applyPromptPresetParams(preset, onChat, 'model')
        expect(out.userValues).not.toHaveProperty('top_k') // db.top_k=40 but schema lacks it
        expect(out.userValues).not.toHaveProperty('max_tokens') // sampling only, never the output cap
    })

    test('-1000 slider-disabled sentinel is treated as unset', () => {
        const preset = presetWith({
            schema: [
                { key: 'presence_penalty', mapsTo: { target: 'body', path: 'presence_penalty' } },
                { key: 'frequency_penalty', mapsTo: { target: 'body', path: 'frequency_penalty' } },
            ],
        })
        const out = applyPromptPresetParams(preset, onChat, 'model')
        expect(out.userValues).not.toHaveProperty('presence_penalty') // PresensePenalty = -1000
        expect(out.userValues.frequency_penalty).toBe(0.5)
    })

    test('wire-flavored alias keys map to the same prompt-preset values (Gemini camelCase)', () => {
        const preset = presetWith({
            schema: [
                { key: 'topP', mapsTo: { target: 'body', path: 'generationConfig.topP' } },
                { key: 'topK', mapsTo: { target: 'body', path: 'generationConfig.topK' } },
            ],
        })
        const out = applyPromptPresetParams(preset, onChat, 'model')
        expect(out.userValues.topP).toBe(0.9)
        expect(out.userValues.topK).toBe(40)
    })

    test('canonical temperature semantic works independently of a custom storage key', () => {
        const preset = presetWith({
            schema: [
                {
                    key: 'randomness',
                    semantic: 'temperature',
                    mapsTo: { target: 'custom', path: 'generation.temperature' },
                },
            ],
        })
        const out = applyPromptPresetParams(preset, onChat, 'model')
        expect(out.userValues.randomness).toBe(0.8)
    })

    test('canonical output semantic applies prompt output priority on custom mappings', () => {
        mockDb.modelPresetPromptPresetFirst = true
        const preset = presetWith({
            schema: [
                {
                    key: 'outputCap',
                    semantic: 'maxOutputTokens',
                    mapsTo: { target: 'custom', path: 'generation.maxTokens' },
                },
            ],
        })
        const out = applyPromptPresetParams(preset, onChat, 'model')
        expect(out.userValues.outputCap).toBe(65535)
    })

    test('non-body mappings are ignored even if the key matches', () => {
        const preset = presetWith({
            schema: [{ key: 'temperature', mapsTo: { target: 'header', path: 'X-Temp' } }],
        })
        expect(applyPromptPresetParams(preset, onChat, 'model')).toBe(preset)
    })

    test('identity when nothing in the schema matches', () => {
        const preset = presetWith({
            schema: [{ key: 'apiKey', mapsTo: { target: 'auth', path: 'apiKey' } }],
        })
        expect(applyPromptPresetParams(preset, onChat, 'model')).toBe(preset)
    })
})
