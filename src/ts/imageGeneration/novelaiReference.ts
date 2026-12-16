import { getNAIImageBaseModel, NAI_V5_FULL_MODELS } from './novelaiEffort.ts'
import { createEntityId } from '../../../shared/entityIds.mjs'

export type NAIReferenceType = 'character' | 'style' | 'character&style' | 'outfit'

export const MAX_NAI_REFERENCES = 16

const NAI_VIBE_MODELS = {
    v4full: 'nai-diffusion-4-full',
    v4curated: 'nai-diffusion-4-curated-preview',
    'v4-5full': 'nai-diffusion-4-5-full',
    'v4-5curated': 'nai-diffusion-4-5-curated',
} as const

export interface NAIPreciseReference {
    id: string
    image?: string
    useCharacterImage?: boolean
    type: NAIReferenceType
    strength: number
    fidelity: number
    preferSameOutfit?: boolean
}

export function usesNAICharacterImage(reference: Pick<NAIPreciseReference, 'useCharacterImage'>) {
    return reference.useCharacterImage === true
}

export interface NAIVibeEncoding {
    encoding: string
    params: { information_extracted: number }
}

export interface NAIVibeData {
    identifier: string
    version: number
    type: string
    image: string
    id: string
    encodings: Record<string, Record<string, NAIVibeEncoding>>
    name: string
    thumbnail: string
    createdAt: number
    importInfo: { model: string; information_extracted: number; strength: number }
}

export interface NAIVibeReference {
    id: string
    data?: NAIVibeData
    informationExtracted?: number
    strength: number
}

export type NAIReferenceMode = 'reference' | 'vibe'

export interface NAIReferencePreset {
    id: string
    name: string
    tagIds?: string[]
    mode: NAIReferenceMode
    preciseReferences: NAIPreciseReference[]
    vibeReferences: NAIVibeReference[]
}

export function limitNAIReferenceList<T extends { id: string }>(entries: T[]): T[] {
    const ids = new Set<string>()
    return entries
        .filter(entry => entry && typeof entry === 'object' && !Array.isArray(entry))
        .slice(0, MAX_NAI_REFERENCES)
        .map(entry => {
            const id = typeof entry.id === 'string' && entry.id && !ids.has(entry.id) ? entry.id : createEntityId()
            ids.add(id)
            return id === entry.id ? entry : { ...entry, id }
        })
}

export function getNAIImageVibeModel(model: string): string | undefined {
    if (model === 'nai-diffusion-4-curated') return 'v4curated'
    return Object.entries(NAI_VIBE_MODELS).find(([, name]) => name === model)?.[0]
}

// Encodings only work with the model they were made for, so other models' entries are never sent.
export function getNAIVibeEncodings(reference: NAIVibeReference, generationModel: string): NAIVibeEncoding[] {
    const model = getNAIImageVibeModel(generationModel)
    return Object.values((model && reference.data?.encodings?.[model]) || {}).filter(
        encoding => typeof encoding?.encoding === 'string' && encoding.encoding.length > 0,
    )
}

export function getNAIVibeEncoding(reference: NAIVibeReference, generationModel: string) {
    const encodings = getNAIVibeEncodings(reference, generationModel)
    return (
        encodings.find(encoding => Number(encoding.params?.information_extracted) === reference.informationExtracted) ??
        encodings[0]
    )
}

export function getNAIPreciseReferenceVersion(model: string) {
    switch (getNAIImageBaseModel(model)) {
        case NAI_V5_FULL_MODELS.high:
        case 'nai-diffusion-5-curated':
            return 5
        case 'nai-diffusion-4-5-full':
        case 'nai-diffusion-4-5-curated':
            return 4.5
    }
}

export function getNAIReferenceType(type: unknown, supportsOutfit: boolean): NAIReferenceType {
    if (type === 'style' || type === 'character&style' || (supportsOutfit && type === 'outfit')) {
        return type
    }
    return 'character'
}

export function getNAIPreferSameOutfit(type: NAIReferenceType, preference?: boolean) {
    return preference ?? type === 'character&style'
}

export function getNAIReferenceStrengthMax(version: number | undefined) {
    return version === 5 ? 5 : 1
}

export function getNAIReferenceStrength(version: number | undefined, strength = 1) {
    const max = getNAIReferenceStrengthMax(version)
    const value = Number.isFinite(strength) ? strength : 1
    return version === 5 ? Math.min(max, value) : Math.min(max, Math.max(0, value))
}

export function supportsNAIReferenceMode(mode: NAIReferenceMode, model: string) {
    return mode === 'vibe' ? !!getNAIImageVibeModel(model) : !!getNAIPreciseReferenceVersion(model)
}

// Rows that cannot be sent (no image, or no encoding for this model) do not count toward the limit.
export function getConfiguredNAIPreciseReferences(references: NAIPreciseReference[] | undefined) {
    return (references ?? []).filter(reference => usesNAICharacterImage(reference) || !!reference.image)
}

export function getConfiguredNAIVibeReferences(references: NAIVibeReference[] | undefined, model: string) {
    return (references ?? []).filter(reference => !!getNAIVibeEncoding(reference, model))
}

export function countNAIReferencePresetEntries(preset: NAIReferencePreset, model: string) {
    return preset.mode === 'vibe'
        ? getConfiguredNAIVibeReferences(preset.vibeReferences, model).length
        : getConfiguredNAIPreciseReferences(preset.preciseReferences).length
}

export function getEnabledNAIReferencePresetIds(globalIds: unknown, chatIds: unknown): string[] {
    const ids = [globalIds, chatIds].flatMap(value => (Array.isArray(value) ? value : []))
    return [...new Set(ids.filter((id): id is string => typeof id === 'string' && id.length > 0))]
}

export interface ResolvedNAIReferences {
    mode?: NAIReferenceMode
    preciseReferences: NAIPreciseReference[]
    vibeReferences: NAIVibeReference[]
    appliedIds: string[]
    count: number
}

// The first applicable preset fixes the mode because NovelAI cannot mix vibe and precise references.
export function resolveNAIReferencePresets(
    presets: unknown,
    enabledIds: string[],
    model: string,
): ResolvedNAIReferences {
    const byId = new Map(
        (Array.isArray(presets) ? (presets as NAIReferencePreset[]) : [])
            .filter(preset => preset && typeof preset.id === 'string')
            .map(preset => [preset.id, preset]),
    )
    const result: ResolvedNAIReferences = { preciseReferences: [], vibeReferences: [], appliedIds: [], count: 0 }
    for (const id of enabledIds) {
        const preset = byId.get(id)
        if (!preset || !supportsNAIReferenceMode(preset.mode, model)) continue
        const count = countNAIReferencePresetEntries(preset, model)
        if (count === 0 || (result.mode && result.mode !== preset.mode)) continue
        if (result.count + count > MAX_NAI_REFERENCES) continue
        result.mode = preset.mode
        if (preset.mode === 'vibe')
            result.vibeReferences.push(...getConfiguredNAIVibeReferences(preset.vibeReferences, model))
        else result.preciseReferences.push(...getConfiguredNAIPreciseReferences(preset.preciseReferences))
        result.appliedIds.push(id)
        result.count += count
    }
    return result
}
