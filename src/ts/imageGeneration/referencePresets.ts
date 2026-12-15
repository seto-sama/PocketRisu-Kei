import { createEntityId, ensureUniqueEntityIds } from '../id'
import { appendPresetItem, duplicatePresetItem, movePresetItem, removePresetItem } from '../preset/collection'
import { normalizePresetTagFields, type PresetTag } from '../preset/tags'
import { cloneChatValue } from '../storage/chatWorkingCopy'
import { limitNAIReferenceList, type NAIReferenceMode, type NAIReferencePreset } from './novelaiReference'

export interface ImageReferencePresetDatabase {
    imageReferencePresets: NAIReferencePreset[]
    imageReferencePresetTags?: PresetTag[]
    imageReferencePresetIds: string[]
}

type ImageReferencePresetCollection = Pick<
    ImageReferencePresetDatabase,
    'imageReferencePresets' | 'imageReferencePresetIds'
>

export function createNAIReferencePreset(name: string, mode: NAIReferenceMode = 'reference'): NAIReferencePreset {
    return { id: createEntityId(), name, mode, preciseReferences: [], vibeReferences: [] }
}

export function normalizeNAIReferencePreset(value: unknown, fallbackName: string): NAIReferencePreset | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
    const preset = normalizePresetTagFields(value as NAIReferencePreset)
    if (typeof preset.name !== 'string') preset.name = fallbackName
    preset.mode = preset.mode === 'vibe' ? 'vibe' : 'reference'
    preset.preciseReferences = Array.isArray(preset.preciseReferences)
        ? limitNAIReferenceList(preset.preciseReferences)
        : []
    preset.vibeReferences = Array.isArray(preset.vibeReferences) ? limitNAIReferenceList(preset.vibeReferences) : []
    return preset
}

export function normalizeImageReferencePresetState(
    db: ImageReferencePresetDatabase,
    fallbackName: (index: number) => string,
): void {
    db.imageReferencePresets = (Array.isArray(db.imageReferencePresets) ? db.imageReferencePresets : [])
        .map((preset, index) => normalizeNAIReferencePreset(preset, fallbackName(index)))
        .filter((preset): preset is NAIReferencePreset => !!preset)
    ensureUniqueEntityIds(db.imageReferencePresets, createEntityId)
    db.imageReferencePresetTags ??= []
    const ids = new Set(db.imageReferencePresets.map(preset => preset.id))
    db.imageReferencePresetIds = Array.isArray(db.imageReferencePresetIds)
        ? [...new Set(db.imageReferencePresetIds)].filter(id => ids.has(id))
        : []
}

export function appendNAIReferencePreset(db: ImageReferencePresetCollection, preset: NAIReferencePreset): void {
    db.imageReferencePresets = appendPresetItem(db.imageReferencePresets, preset).items
}

export function duplicateNAIReferencePreset(db: ImageReferencePresetCollection, index: number, copyLabel: string) {
    const result = duplicatePresetItem(
        db.imageReferencePresets,
        index,
        source => ({
            ...cloneChatValue(source),
            id: createEntityId(),
            name: `${source.name} ${copyLabel}`,
        }),
        index + 1,
    )
    if (result.changed) db.imageReferencePresets = result.items
    return result.changed
}

export function removeNAIReferencePreset(db: ImageReferencePresetCollection, index: number): boolean {
    const target = db.imageReferencePresets[index]
    const result = removePresetItem(db.imageReferencePresets, -1, index, 0)
    if (!result.changed || !target) return false
    db.imageReferencePresets = result.items
    db.imageReferencePresetIds = db.imageReferencePresetIds.filter(id => id !== target.id)
    return true
}

export function moveNAIReferencePreset(db: ImageReferencePresetCollection, fromIndex: number, toIndex: number): void {
    const result = movePresetItem(db.imageReferencePresets, -1, fromIndex, toIndex)
    if (result.changed) db.imageReferencePresets = result.items
}
