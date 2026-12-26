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
  resolveChatMaxResponseTokens,
  applyPromptPresetParams,
} from './modelPresetBinding'
import { getPresetMaxOutputTokens } from 'src/ts/preset/runtime/effectiveConfig'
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
          aux: { memory: 'p-main', translate: 'p-main', otherAx: 'p-main' },
        },
      }
      mockDb.defaultModelBinding = {
        main: 'p-global',
        sub: 'p-global',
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
})

describe('resolveChatModelBinding — auxiliary slots', () => {
  test('uses a bound slot even where the retired switch was off, and the sub binding for an empty slot', () => {
    const memory = { id: 'p-memory', name: 'Memory' }
    mockDb.modelPresets.push(memory)
    const chat = { modelBinding: { sub: 'p-main', separateAux: false, aux: { memory: 'p-memory', translate: '' } } }
    expect(resolveChatModelBinding(chat, 'memory')).toEqual({ kind: 'modelPreset', preset: memory })
    expect(resolveChatModelBinding(chat, 'translate')).toEqual({ kind: 'modelPreset', preset: PRESET })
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

  test('uses the prompt-preset budget only when explicitly preferred', () => {
    mockDb.maxContext = 8192
    mockDb.modelPresetPromptPresetFirst = true
    mockDb.modelPresets = [presetWith({ maxContext: 32_000 })]
    expect(resolveChatMaxContextTokens(chat)).toBe(8192)
  })
})

describe('getPresetMaxOutputTokens — output cap comes from the preset, not db.maxResponse', () => {
  const maxTokens = { key: 'max_tokens', mapsTo: { target: 'body', path: 'max_tokens' } }
  const gemini = { key: 'maxOutputTokens', mapsTo: { target: 'body', path: 'generationConfig.maxOutputTokens' } }
  const bedrock = { key: 'maxTokens', mapsTo: { target: 'body', path: 'inferenceConfig.maxTokens' } }

  test.each([
    { userValues: { max_tokens: 16000 }, expected: 16000 },
    { userValues: {}, expected: 4096 },
    { userValues: { max_tokens: 0 }, expected: undefined },
  ])('resolves user value $userValues against the schema default', ({ userValues, expected }) => {
    const preset = presetWith({ schema: [{ ...maxTokens, default: 4096 }], userValues })
    expect(getPresetMaxOutputTokens(preset)).toBe(expected)
  })

  test('resolves nested defaults by schema path or explicit semantic', () => {
    const google = presetWith({ schema: [gemini], defaults: { generationConfig: { maxOutputTokens: 2048 } } })
    const aws = presetWith({
      schema: [{ ...bedrock, key: 'outputCap', semantic: 'maxOutputTokens' }],
      defaults: { inferenceConfig: { maxTokens: 3072 } },
    })
    expect(getPresetMaxOutputTokens(google)).toBe(2048)
    expect(getPresetMaxOutputTokens(aws)).toBe(3072)
  })

  test('uses snapshot defaults only in the absence of an override, including pre-schema presets', () => {
    const defaults = { max_tokens: 8192 }
    const legacy = presetWith({ schema: [{ key: 'apiKey', mapsTo: { target: 'auth', path: 'apiKey' } }], defaults })
    const current = presetWith({ schema: [maxTokens], defaults })
    const overridden = presetWith({
      schema: [{ ...maxTokens, default: 4096 }],
      defaults,
      userValues: { max_tokens: 16000 },
    })
    expect(getPresetMaxOutputTokens(legacy)).toBe(8192)
    expect(getPresetMaxOutputTokens(current)).toBe(8192)
    expect(getPresetMaxOutputTokens(overridden)).toBe(16000)
  })
})

describe('resolveChatMaxResponseTokens — output limit comes from the bound preset', () => {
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

  test('schema-gated: params the profile does not declare are not injected (top_k), and output caps never are', () => {
    const preset = presetWith({ schema: SAMPLING_SCHEMA })
    const out = applyPromptPresetParams(preset, onChat, 'model')
    expect(out.userValues).not.toHaveProperty('top_k') // db.top_k=40 but schema lacks it
    expect(out.userValues).not.toHaveProperty('max_tokens') // sampling only, never the output cap
  })
})
