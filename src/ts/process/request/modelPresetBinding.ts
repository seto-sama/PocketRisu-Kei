import { resolveModelPresetCredential } from '../../preset/runtime/credential'
import { getEffectiveModelBinding } from '../../chatBindingState'
import { getDatabase, type Chat, type Database } from 'src/ts/storage/database.svelte'
import type { AdapterCredential } from 'src/ts/preset/adapter'
import type { ModelPreset } from 'src/ts/preset/types'
import {
    getPresetMaxOutputTokens,
    isOutputTokenField,
    isPositiveNumber,
} from 'src/ts/preset/runtime/effectiveConfig'
import type { ModelModeExtended } from './shared'

export type ResolvedBinding =
    | { kind: 'modelPreset'; preset: ModelPreset }
    | { kind: 'block'; reason: 'main-unset' | 'sub-unset' }

function findPreset(id: string | undefined, presets: ModelPreset[]): ModelPreset | undefined {
    if (!id) return undefined
    return presets.find((p) => p.id === id)
}

// Unresolved main or sub bindings block instead of silently choosing another
// model, which could incur cost. Keep dangling IDs so a re-import can reconnect them.
export function resolveChatModelBinding(
    chat: Chat | null | undefined,
    mode: ModelModeExtended,
    moduleId?: string,
    presetOverrideId?: string,
): ResolvedBinding {
    const db = getDatabase()
    if (presetOverrideId) {
        const overridePreset = findPreset(presetOverrideId, db.modelPresets ?? [])
        return overridePreset
            ? { kind: 'modelPreset', preset: overridePreset }
            : { kind: 'block', reason: mode === 'model' ? 'main-unset' : 'sub-unset' }
    }
    if (moduleId) {
        const modulePreset = findPreset(db.moduleModelBindings?.[moduleId], db.modelPresets ?? [])
        if (modulePreset) return { kind: 'modelPreset', preset: modulePreset }
    }
    const set = getEffectiveModelBinding(db, chat)
    if (!set) {
        return { kind: 'block', reason: mode === 'model' ? 'main-unset' : 'sub-unset' }
    }

    const presets = db.modelPresets ?? []

    if (mode === 'model') {
        const main = findPreset(set.main, presets)
        return main
            ? { kind: 'modelPreset', preset: main }
            : { kind: 'block', reason: 'main-unset' }
    }

    const sub = findPreset(set.sub, presets)

    if (mode !== 'submodel' && set.separateAux) {
        const auxPreset = findPreset(set.aux?.[mode], presets)
        if (auxPreset) return { kind: 'modelPreset', preset: auxPreset }
    }

    return sub
        ? { kind: 'modelPreset', preset: sub }
        : { kind: 'block', reason: 'sub-unset' }
}

// Read the model preset's own cap: prompt presets can carry unrelated limits that cause false context errors.
export function resolvePresetMaxOutputTokens(preset: ModelPreset, defaultValue?: number): number | undefined {
    return getPresetMaxOutputTokens(preset, defaultValue)
}

export const DEFAULT_MODEL_PRESET_MAX_CONTEXT = 65_000

export function resolveChatMaxContextTokens(chat: Chat | null | undefined): number {
    const db = getDatabase()
    const binding = resolveChatModelBinding(chat, 'model')
    if (binding.kind !== 'modelPreset') return db.maxContext

    const preset = binding.preset
    const configuredBudget = db.modelPresetPromptPresetFirst
        ? db.maxContext
        : isPositiveNumber(preset.maxContext)
            ? preset.maxContext
            : isPositiveNumber(db.modelPresetDefaultMaxContext)
                ? db.modelPresetDefaultMaxContext
                : DEFAULT_MODEL_PRESET_MAX_CONTEXT
    const modelLimit = preset.profileSnapshot.limits?.contextWindowTokens
    return isPositiveNumber(modelLimit)
        ? Math.min(configuredBudget, modelLimit)
        : configuredBudget
}

export function resolveChatMaxResponseTokens(chat: Chat | null | undefined, mode: ModelModeExtended = 'model'): number {
    const db = getDatabase()
    let binding = resolveChatModelBinding(chat, mode)
    let isMain = mode === 'model'
    if (binding.kind !== 'modelPreset' && !isMain) {
        binding = resolveChatModelBinding(chat, 'model')
        isMain = true
    }
    // prompt-preset limits only reach main requests, as in applyPromptPresetParams
    if (isMain && db.modelPresetPromptPresetFirst) return db.maxResponse
    if (binding.kind === 'modelPreset') {
        const presetOut = resolvePresetMaxOutputTokens(binding.preset, isMain ? db.modelPresetDefaultMaxResponse : undefined)
        if (presetOut !== undefined) return presetOut
        if (isMain && isPositiveNumber(db.modelPresetDefaultMaxResponse)) return db.modelPresetDefaultMaxResponse
    }
    return db.maxResponse
}

const PROMPT_PARAM_READERS: Record<string, (db: Database) => number | undefined> = {
    temperature: (db) => hundredScale(db.temperature),
    top_p: (db) => db.top_p,
    topP: (db) => db.top_p,
    top_k: (db) => db.top_k,
    topK: (db) => db.top_k,
    frequency_penalty: (db) => hundredScale(db.frequencyPenalty),
    frequencyPenalty: (db) => hundredScale(db.frequencyPenalty),
    presence_penalty: (db) => hundredScale(db.PresensePenalty),
    presencePenalty: (db) => hundredScale(db.PresensePenalty),
    repetition_penalty: (db) => db.repetition_penalty,
    min_p: (db) => db.min_p,
    top_a: (db) => db.top_a,
}

// Slider values are stored as hundredths; -1000 means disabled.
function hundredScale(value: number | undefined): number | undefined {
    if (value === undefined || value === -1000) return undefined
    return value / 100
}

// Restrict overrides to schema fields so providers don't receive unsupported parameters.
// Custom-body and additional-parameter overrides are merged later and keep precedence.
export function applyPromptPresetParams(
    preset: ModelPreset,
    chat: Chat | null | undefined,
    mode: ModelModeExtended,
): ModelPreset {
    if (mode !== 'model') return preset
    const schema = preset.profileSnapshot?.schema
    if (!schema || schema.length === 0) return preset

    const db = getDatabase()
    const overrides: Record<string, unknown> = {}
    for (const field of schema) {
        const mappedParameterTarget =
            field.mapsTo?.target === 'body'
            || field.mapsTo?.target === 'custom'
        const outputField =
            field.semantic === 'maxOutputTokens'
            || (
                field.semantic === undefined
                && mappedParameterTarget
                && isOutputTokenField(field)
            )
        if (outputField) {
            if (db.modelPresetPromptPresetFirst && isPositiveNumber(db.maxResponse)) {
                overrides[field.key] = db.maxResponse
            }
            else if (
                !db.modelPresetPromptPresetFirst &&
                !Object.prototype.hasOwnProperty.call(preset.userValues ?? {}, field.key) &&
                isPositiveNumber(db.modelPresetDefaultMaxResponse)
            ) {
                overrides[field.key] = db.modelPresetDefaultMaxResponse
            }
            continue
        }
        if (!db.modelPresetPromptParamsFirst && !chat?.usePromptPresetParams) continue
        const read = field.semantic === 'temperature'
            ? PROMPT_PARAM_READERS.temperature
            : field.semantic === undefined && mappedParameterTarget
                ? PROMPT_PARAM_READERS[field.key]
                : undefined
        if (!read) continue
        const value = read(db)
        if (value === undefined || value === null || Number.isNaN(value) || value === -1000) continue
        overrides[field.key] = value
    }
    if (Object.keys(overrides).length === 0) return preset

    // Shallow copy on purpose: the stored preset (db state) must not be mutated,
    // and adapters only read. profileSnapshot stays shared by reference.
    return { ...preset, userValues: { ...(preset.userValues ?? {}), ...overrides } }
}

// Lift schema auth values into the adapter credential because
// `buildPreparedRequest` skips auth-target fields. Google service-account JSON
// is exchanged for an access token during credential resolution.
export function buildModelPresetCredential(preset: ModelPreset): AdapterCredential | undefined {
    return resolveModelPresetCredential(preset, getDatabase().apiKeyPool)
}
