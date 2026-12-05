import {
    getModelPresetAdapterDefinition,
    type HttpAdapterKind,
    type ModelPresetAdapterDefinition,
} from '../adapter/registry.ts'
import {
    hasCustomFlag,
    hasPresetFlag,
    hasPresetImageOutput,
    isCustomPreset,
    resolveCustomRuntimePreset,
} from '../adapter/customPreset.ts'
import { resolveModelPresetAdapterKind } from '../adapter/openaiApiMode.ts'
import type { AdapterKind, ModelPreset } from '../types.ts'
import { getPresetMaxOutputTokens, getPresetModelIdValue } from './effectiveConfig.ts'

export type ModelPresetBackend = 'http' | 'plugin' | 'echo'

export interface CompiledPresetFeatures {
    readonly streaming: boolean
    readonly tools: boolean
    readonly vision: boolean
    readonly audioInput: boolean
    readonly videoInput: boolean
    readonly mediaOutput: boolean
    readonly cache: boolean
    readonly jsonSchema: boolean
}

export interface CompiledPresetAvailability {
    readonly streaming: boolean
    readonly tools: boolean
    readonly vision: boolean
    readonly cache: boolean
    readonly jsonSchema: boolean
}

export interface CompiledPresetBehavior {
    readonly canFoldSystemPrompt: boolean
    readonly foldSystemPrompt: boolean
    readonly keepFirstSystemPrompt: boolean
    readonly alternateRole: boolean
    readonly startWithUserInput: boolean
    readonly developerRole: boolean
    readonly deepSeekThinkingInput: boolean
}

interface CompiledModelPresetBase {
    /** The persisted object. It is never mutated by compilation. */
    readonly sourcePreset: ModelPreset
    readonly preset: ModelPreset
    readonly backend: ModelPresetBackend
    readonly adapterKind: AdapterKind
    readonly modelId: unknown
    readonly availability: CompiledPresetAvailability
    readonly features: CompiledPresetFeatures
    readonly behavior: CompiledPresetBehavior
    readonly generation: {
        readonly maxOutputTokens?: number
    }
}

export interface CompiledHttpModelPreset extends CompiledModelPresetBase {
    readonly backend: 'http'
    readonly adapterKind: HttpAdapterKind
    readonly adapter: ModelPresetAdapterDefinition
}

export interface CompiledPluginModelPreset extends CompiledModelPresetBase {
    readonly backend: 'plugin'
    readonly adapterKind: 'plugin'
}

export interface CompiledEchoModelPreset extends CompiledModelPresetBase {
    readonly backend: 'echo'
    readonly adapterKind: 'echo'
}

export type CompiledModelPreset =
    | CompiledHttpModelPreset
    | CompiledPluginModelPreset
    | CompiledEchoModelPreset

export interface CompileModelPresetOptions {
    jsonSchemaRequested?: boolean
}

// Presets stay pinned to snapshots; legacy shapes are normalized at DB load.
export function compileModelPreset(
    sourcePreset: ModelPreset,
    options: CompileModelPresetOptions = {},
): CompiledModelPreset {
    const preset = resolveCustomRuntimePreset(sourcePreset)
    const adapterKind = resolveModelPresetAdapterKind(preset)
    const adapter = getModelPresetAdapterDefinition(adapterKind)
    const capabilitiesDeclared = preset.profileSnapshot.capabilities !== undefined
    const declared = new Set(preset.profileSnapshot.capabilities ?? [])
    const custom = isCustomPreset(preset)

    const foldingPolicy = adapter?.support.systemPromptFolding
    const keepOnlyLeadingSystemPrompt = foldingPolicy === 'leading-only'
    const canFoldSystemPrompt = adapterKind === 'plugin'
        || foldingPolicy === 'always'
        || (foldingPolicy === 'custom-only' && custom)
    const imageOutput = adapterKind === 'google-gemini'
        && hasPresetImageOutput(preset)
    const audioOutput = adapterKind === 'google-gemini'
        && hasPresetFlag(preset, 'hasAudioOutput')
    const availability: CompiledPresetAvailability = {
        streaming: adapterKind === 'plugin' || adapterKind === 'echo'
            ? declared.has('streaming')
            : adapter?.support.streaming === true
                && (!capabilitiesDeclared || declared.has('streaming')),
        tools: adapter?.support.tools === true && declared.has('tools'),
        vision: adapter?.support.vision === true,
        cache: adapterKind === 'google-gemini' && declared.has('cache'),
        jsonSchema: adapter?.support.jsonSchema === true && declared.has('json'),
    }

    const features: CompiledPresetFeatures = {
        streaming: availability.streaming,
        tools: availability.tools && preset.toolUse === true,
        vision: availability.vision
            && (declared.has('vision') || preset.imageInput === true),
        audioInput: adapterKind === 'google-gemini'
            && hasPresetFlag(preset, 'hasAudioInput'),
        videoInput: adapterKind === 'google-gemini'
            && hasPresetFlag(preset, 'hasVideoInput'),
        mediaOutput: imageOutput
            || audioOutput
            || (
                adapterKind === 'openai-compatible'
                && preset.profileSnapshot.providerBaseId === 'openai'
                && preset.profileSnapshot.endpoint.url?.includes('/images/generations') === true
            ),
        cache: availability.cache && preset.promptCaching?.enabled === true,
        jsonSchema:
            availability.jsonSchema
            && options.jsonSchemaRequested === true,
    }
    const behavior: CompiledPresetBehavior = {
        canFoldSystemPrompt,
        foldSystemPrompt: keepOnlyLeadingSystemPrompt
            || (canFoldSystemPrompt && preset.foldSystemPrompt === true),
        keepFirstSystemPrompt:
            keepOnlyLeadingSystemPrompt
            || (canFoldSystemPrompt
                && preset.foldSystemPrompt === true
                && preset.keepFirstSystemPrompt === true),
        alternateRole: preset.alternateRole === true,
        startWithUserInput: preset.startWithUserInput === true,
        developerRole:
            hasCustomFlag(preset, 'DeveloperRole')
            && (
                adapterKind === 'openai-compatible'
                || adapterKind === 'openai-responses'
            ),
        deepSeekThinkingInput:
            adapterKind === 'openai-compatible'
            && hasPresetFlag(preset, 'deepSeekThinkingInput'),
    }
    const common = {
        sourcePreset,
        preset,
        adapterKind,
        modelId: getPresetModelIdValue(preset),
        availability,
        features,
        behavior,
        generation: { maxOutputTokens: getPresetMaxOutputTokens(preset) },
    }

    if (adapterKind === 'plugin') {
        return { ...common, backend: 'plugin', adapterKind }
    }
    if (adapterKind === 'echo') {
        return { ...common, backend: 'echo', adapterKind }
    }
    if (!adapter) {
        // Fail malformed imported snapshots here before they reach a transport.
        throw new Error(
            `Model preset adapter "${adapterKind}" does not have an HTTP implementation.`,
        )
    }
    return {
        ...common,
        backend: 'http',
        adapterKind: adapter.kind,
        adapter,
    }
}
