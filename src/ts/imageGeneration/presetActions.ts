import { language } from 'src/lang'
import { alertConfirm, alertError, notifyError, notifySuccess } from '../alert.svelte'
import { DBState } from '../stores.svelte'
import { selectSingleImportFile } from '../util'
import { withPresetUndo } from '../preset/undo'
import {
    appendImageGenerationPreset,
    createImageGenerationPreset,
    decodeImageGenerationPresetFile,
    duplicateImageGenerationPreset,
    removeImageGenerationPreset,
    type ImageGenerationPreset,
    type ImageGenerationPresetSettings,
} from './presets'

export function addImagePreset(baseSettings: ImageGenerationPresetSettings): void {
    appendImageGenerationPreset(DBState.db, createImageGenerationPreset(language.imageGenerationPresetNew, baseSettings))
}

export function duplicateImagePreset(index: number): void {
    if (duplicateImageGenerationPreset(DBState.db, index, language.copy)) notifySuccess(language.presetDuplicated)
}

/** Resolves to the removed preset, or undefined when the user cancelled or it was the last one. */
export async function deleteImagePreset(index: number): Promise<ImageGenerationPreset | undefined> {
    const presets = DBState.db.imageGenerationPresets
    if (presets.length <= 1) {
        notifyError(language.errors.onlyOnePreset)
        return undefined
    }
    const target = presets[index]
    if (!target || !await alertConfirm(`${language.removeConfirm}${target.name}`)) return undefined
    return withPresetUndo(
        ['imageGenerationPresets'],
        () => removeImageGenerationPreset(DBState.db, index) ? target : undefined,
    )
}

export async function importImagePreset(baseSettings: ImageGenerationPresetSettings): Promise<void> {
    try {
        const file = await selectSingleImportFile()
        if (!file?.data) return
        appendImageGenerationPreset(DBState.db, decodeImageGenerationPresetFile(
            file.data,
            baseSettings,
            language.imageGenerationPresetInvalid,
        ))
        notifySuccess(language.successImport)
    } catch (error) {
        alertError(`${error}`)
    }
}
