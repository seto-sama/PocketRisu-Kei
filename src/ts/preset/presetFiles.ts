import { Buffer } from 'buffer'
import { createEntityId } from 'src/ts/id'
import { forageStorage } from '../globalApi.svelte'
import { normalizeTextTheme } from '../gui/textTheme'
import {
    type botPreset,
    normalizePromptTemplate,
    normalizeTheme,
    presetTemplate,
    themePresetTemplate,
    type themePreset,
} from '../storage/database.svelte'
import { importedTagFields, normalizePresetTagFields } from './tags'
import { pickFields } from '../util/pickFields'
import { defaultColorScheme, normalizeColorScheme } from '../gui/colorscheme'

export type PresetImportFile = {
    name: string
    data: Uint8Array
}

const themeFields = Object.keys(themePresetTemplate).filter(key => key !== 'id' && key !== 'name')
const importedThemeFields = [...Object.keys(themePresetTemplate), ...importedTagFields]

const optionalPromptPresetFields = {
    tagIds: true,
    image: true,
    seperateModels: false,
    seperateModelsForAxModels: false,
    seperateParameters: false,
    seperateParametersEnabled: false,
} satisfies Record<Exclude<keyof botPreset, keyof typeof presetTemplate>, boolean>
const importedPromptPresetFields = [
    ...Object.keys(presetTemplate),
    // Keep these fields on the preset for round trips with other forks.
    'groupTemplate',
    'OAIPrediction',
    ...Object.keys(optionalPromptPresetFields).filter(
        field => optionalPromptPresetFields[field as keyof typeof optionalPromptPresetFields],
    ),
    ...importedTagFields,
]

function importedPromptPreset(value: unknown): botPreset {
    return { ...presetTemplate, ...pickFields<botPreset>(value, importedPromptPresetFields) }
}

function isThemePreset(value: unknown): value is Partial<themePreset> {
    return (
        !!value &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        themeFields.some(key => Object.hasOwn(value, key))
    )
}

export async function readThemePresetFile(file: PresetImportFile): Promise<themePreset> {
    const decoded = await forageStorage.decodeFile(file.name.endsWith('.risutheme') ? 'theme' : 'json', file.data)
    if (!isThemePreset(decoded)) throw new Error(`Unsupported theme preset format: ${file.name}`)
    const pre = { ...structuredClone(themePresetTemplate), ...pickFields<themePreset>(decoded, importedThemeFields) }
    // PocketRisu files keep the width under its pre-rename key.
    const legacyWidth = (decoded as { nodeOnlyStandardChatWidth?: unknown }).nodeOnlyStandardChatWidth
    if (
        !Object.hasOwn(decoded, 'standardChatWidth') &&
        (legacyWidth === 'standard' || legacyWidth === 'wide' || legacyWidth === 'full')
    ) {
        pre.standardChatWidth = legacyWidth
    }
    pre.colorScheme = normalizeColorScheme(pre.colorScheme) ?? structuredClone(defaultColorScheme)
    pre.name = pre.name ?? 'Imported Theme'
    pre.id = createEntityId()
    pre.theme = normalizeTheme(pre.theme)
    pre.textTheme = normalizeTextTheme(pre.textTheme)
    return normalizePresetTagFields(pre)
}

function isRisuPreset(value: unknown): value is Partial<botPreset> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return false
    }
    const preset = value as Record<string, unknown>
    return (
        Object.prototype.hasOwnProperty.call(preset, 'promptTemplate') ||
        Array.isArray(preset.formatingOrder) ||
        typeof preset.mainPrompt === 'string' ||
        typeof preset.jailbreak === 'string' ||
        typeof preset.globalNote === 'string'
    )
}

export async function isSupportedPromptPresetJSON(content: string): Promise<boolean> {
    try {
        const parsed = JSON.parse(content)
        if (isRisuPreset(parsed)) return true
    } catch {
        return false
    }
    const { detectPromptJSONType } = await import('../process/prompt')
    return detectPromptJSONType(content) !== 'NOTSUPPORTED'
}

function finishImportedPreset(pre: botPreset, hasImportedPromptTemplate = true): botPreset {
    normalizePresetTagFields(pre)
    pre.promptTemplate = normalizePromptTemplate(hasImportedPromptTemplate ? pre.promptTemplate : undefined, pre)
    pre.name ||= 'Imported'
    pre.id = createEntityId()
    return pre
}

export async function readPromptPresetFiles(files: PresetImportFile[]): Promise<botPreset> {
    const nativeFiles = files.filter(file => {
        const name = file.name.toLowerCase()
        return name.endsWith('.risupreset') || name.endsWith('.risup')
    })
    if (nativeFiles.length > 0) {
        if (files.length !== 1) {
            throw new Error('Risu preset files must be imported one at a time.')
        }
        const importedPreset = await forageStorage.decodeFile('preset', nativeFiles[0].data)
        const hasPromptTemplate = Object.prototype.hasOwnProperty.call(importedPreset, 'promptTemplate')
        return finishImportedPreset(importedPromptPreset(importedPreset), hasPromptTemplate)
    }

    // Load tokenizer-heavy conversion code only for non-native imports.
    const { convertPromptFiles, detectPromptJSONType } = await import('../process/prompt')
    const conversionFiles = files.map(file => {
        const content = Buffer.from(file.data).toString('utf-8')
        return {
            name: file.name,
            content,
            type: detectPromptJSONType(content),
        }
    })

    if (files.length > 1) {
        const unsupported = conversionFiles.find(file => file.type === 'NOTSUPPORTED')
        if (unsupported) {
            throw new Error(`Unsupported prompt preset format: ${unsupported.name}`)
        }
        return finishImportedPreset(convertPromptFiles(conversionFiles, presetTemplate))
    }

    const conversionFile = conversionFiles[0]
    if (conversionFile.type !== 'NOTSUPPORTED') {
        return finishImportedPreset(convertPromptFiles(conversionFiles, presetTemplate))
    }

    const importedPreset = await forageStorage.decodeFile('json', files[0].data)
    if (!isRisuPreset(importedPreset)) {
        throw new Error(`Unsupported prompt preset format: ${conversionFile.name}`)
    }
    const hasPromptTemplate = Object.prototype.hasOwnProperty.call(importedPreset, 'promptTemplate')
    return finishImportedPreset(importedPromptPreset(importedPreset), hasPromptTemplate)
}
