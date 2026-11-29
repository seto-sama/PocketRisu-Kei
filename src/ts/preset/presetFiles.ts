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
import { prebuiltPresets } from '../process/templates/templates'
import { normalizePresetTagFields } from './tags'

export type PresetImportFile = {
    name: string
    data: Uint8Array
}

const themeFields = Object.keys(themePresetTemplate).filter(key => key !== 'id' && key !== 'name')

function isThemePreset(value: unknown): value is Partial<themePreset> {
    return !!value && typeof value === 'object' && !Array.isArray(value)
        && themeFields.some(key => Object.hasOwn(value, key))
}

export async function readThemePresetFile(file: PresetImportFile): Promise<themePreset> {
    const decoded = await forageStorage.decodeFile(file.name.endsWith('.risutheme') ? 'theme' : 'json', file.data)
    if (!isThemePreset(decoded)) throw new Error(`Unsupported theme preset format: ${file.name}`)
    const pre = { ...structuredClone(themePresetTemplate), ...decoded }
    pre.name = pre.name ?? "Imported Theme"
    pre.id = createEntityId()
    pre.theme = normalizeTheme(pre.theme)
    pre.textTheme = normalizeTextTheme(pre.textTheme)
    return normalizePresetTagFields(pre)
}

function isRisuPreset(value:unknown):value is Partial<botPreset>{
    if(!value || typeof value !== 'object' || Array.isArray(value)){
        return false
    }
    const preset = value as Record<string, unknown>
    return Object.prototype.hasOwnProperty.call(preset, 'promptTemplate')
        || Array.isArray(preset.formatingOrder)
        || typeof preset.mainPrompt === 'string'
        || typeof preset.jailbreak === 'string'
        || typeof preset.globalNote === 'string'
}

function isNovelAIPreset(value:unknown):boolean{
    if(!value || typeof value !== 'object' || Array.isArray(value)){
        return false
    }
    const preset = value as Record<string, unknown>
    return typeof preset.presetVersion === 'number'
        && preset.presetVersion >= 3
        && !!preset.parameters
        && typeof preset.parameters === 'object'
        && !Array.isArray(preset.parameters)
}

export async function isSupportedPromptPresetJSON(content:string):Promise<boolean>{
    try {
        const parsed = JSON.parse(content)
        if(isNovelAIPreset(parsed) || isRisuPreset(parsed)) return true
    } catch {
        return false
    }
    const { detectPromptJSONType } = await import('../process/prompt')
    return detectPromptJSONType(content) !== 'NOTSUPPORTED'
}

function finishImportedPreset(pre:botPreset, hasImportedPromptTemplate = true):botPreset{
    normalizePresetTagFields(pre)
    pre.promptTemplate = normalizePromptTemplate(hasImportedPromptTemplate ? pre.promptTemplate : undefined, pre)
    pre.name ||= "Imported"
    pre.id = createEntityId()
    return pre
}

export async function readPromptPresetFiles(files:PresetImportFile[]):Promise<botPreset>{
    const nativeFiles = files.filter(file => {
        const name = file.name.toLowerCase()
        return name.endsWith('.risupreset') || name.endsWith('.risup')
    })
    if(nativeFiles.length > 0){
        if(files.length !== 1){
            throw new Error('Risu preset files must be imported one at a time.')
        }
        const importedPreset = await forageStorage.decodeFile('preset', nativeFiles[0].data)
        const hasPromptTemplate = Object.prototype.hasOwnProperty.call(importedPreset, 'promptTemplate')
        return finishImportedPreset({...presetTemplate, ...importedPreset}, hasPromptTemplate)
    }

    // Prompt conversion pulls in tokenizer-related code, so load it only when
    // importing a non-native preset rather than on every database startup.
    const { convertPromptFiles, detectPromptJSONType } = await import('../process/prompt')
    const conversionFiles = files.map(file => {
        const content = Buffer.from(file.data).toString('utf-8')
        return {
            name: file.name,
            content,
            type: detectPromptJSONType(content),
        }
    })

    if(files.length > 1){
        const unsupported = conversionFiles.find(file => file.type === 'NOTSUPPORTED')
        if(unsupported){
            throw new Error(`Unsupported prompt preset format: ${unsupported.name}`)
        }
        return finishImportedPreset(convertPromptFiles(conversionFiles, presetTemplate))
    }

    const conversionFile = conversionFiles[0]
    if(conversionFile.type !== 'NOTSUPPORTED'){
        return finishImportedPreset(convertPromptFiles(conversionFiles, presetTemplate))
    }

    const importedPreset = await forageStorage.decodeFile('json', files[0].data)
    if(isNovelAIPreset(importedPreset)){
        const pre = {...presetTemplate, ...importedPreset}
        const pr = structuredClone(prebuiltPresets.NAI)
        pr.temperature = pre.parameters.temperature * 100
        pr.maxResponse = pre.parameters.max_length
        pr.PresensePenalty = pre.parameters.repetition_penalty_presence * 100
        pr.name = pre.name ?? "Imported"
        return finishImportedPreset(pr)
    }

    if(!isRisuPreset(importedPreset)){
        throw new Error(`Unsupported prompt preset format: ${conversionFile.name}`)
    }
    const hasPromptTemplate = Object.prototype.hasOwnProperty.call(importedPreset, 'promptTemplate')
    return finishImportedPreset({...presetTemplate, ...importedPreset}, hasPromptTemplate)
}
