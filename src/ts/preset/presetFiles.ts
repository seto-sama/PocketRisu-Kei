import { Buffer } from 'buffer'
import { language } from 'src/lang'
import { createEntityId } from 'src/ts/id'
import { withExportColorSchemes } from '../../../server/utils/colorScheme.js'
import { alertError, notifySuccess } from '../alert.svelte'
import { forageStorage } from '../globalApi.svelte'
import { normalizeTextTheme } from '../gui/textTheme'
import {
    type botPreset,
    getDatabase,
    normalizePromptTemplate,
    normalizeTheme,
    presetTemplate,
    saveCurrentPreset,
    saveCurrentThemePreset,
    themePresetTemplate,
} from '../storage/database.svelte'
import { prebuiltPresets } from '../process/templates/templates'
import { selectMultipleImportFiles, selectSingleImportFile } from '../util'
import { appendPresetItem } from './collection'
import { exportPresetFile } from './export'
import { normalizePresetTagFields } from './tags'

export async function downloadThemePreset(id: number){
    const current = getDatabase()
    if (!current.themePresets[id]) return
    const db = { ...current, themePresets: [...current.themePresets] }
    saveCurrentThemePreset(db)
    const pres = withExportColorSchemes(structuredClone(db.themePresets[id]))
    pres.customBackground = ''

    await exportPresetFile(`${pres.name}_theme.json`, forageStorage.encodeFile('json', pres))
}

export async function importThemePreset(f: {
    name: string
    data: Uint8Array
} | null = null){
    if(!f){
        f = await selectSingleImportFile()
    }
    if(!f) return

    let pre: any
    if(f.name.endsWith('.risutheme')){
        pre = {
            ...structuredClone(themePresetTemplate),
            ...await forageStorage.decodeFile('theme', f.data)
        }
    } else {
        pre = {
            ...structuredClone(themePresetTemplate),
            ...await forageStorage.decodeFile('json', f.data)
        }
    }

    if(!pre) return

    let db = getDatabase()
    pre.name = pre.name ?? "Imported Theme"
    pre.id = createEntityId()
    pre.theme = normalizeTheme(pre.theme)
    pre.textTheme = normalizeTextTheme(pre.textTheme)
    db.themePresets = appendPresetItem(db.themePresets, normalizePresetTagFields(pre)).items
    notifySuccess(language.successImport)
}

export async function downloadPreset(index:number){
    const db = getDatabase()
    if (!db.botPresets[index]) return
    saveCurrentPreset()
    const pres = structuredClone(db.botPresets[index])
    pres.openAIKey = ''
    pres.forceReplaceUrl = ''
    pres.forceReplaceUrl2 = ''
    pres.proxyKey = ''

    await exportPresetFile(pres.name + "_preset.risup", forageStorage.encodeFile('preset', pres))
}


type PresetImportFile = {
    name:string
    data:Uint8Array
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
        || typeof preset.apiType === 'string'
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

function addImportedPreset(pre:botPreset, hasImportedPromptTemplate = true){
    normalizePresetTagFields(pre)
    pre.promptTemplate = normalizePromptTemplate(hasImportedPromptTemplate ? pre.promptTemplate : undefined, pre)
    pre.name ||= "Imported"
    pre.id = createEntityId()
    const db = getDatabase()
    if(!Array.isArray(db.botPresets)){
        db.botPresets = []
    }
    db.botPresets = appendPresetItem(db.botPresets, pre).items
}

export async function importPreset(input:PresetImportFile|PresetImportFile[]|null = null):Promise<boolean>{
    try{
        const files = input
            ? (Array.isArray(input) ? input : [input])
            : await selectMultipleImportFiles()
        if(files.length === 0){
            return false
        }

        const nativeFiles = files.filter(file => {
            const name = file.name.toLowerCase()
            return name.endsWith('.risupreset') || name.endsWith('.risup')
        })
        if(nativeFiles.length > 0){
            if(files.length !== 1){
                throw new Error('Risu preset files must be imported one at a time.')
            }
            const file = nativeFiles[0]
            const importedPreset = await forageStorage.decodeFile('preset', file.data)
            const hasPromptTemplate = Object.prototype.hasOwnProperty.call(importedPreset, 'promptTemplate')
            addImportedPreset({...presetTemplate, ...importedPreset}, hasPromptTemplate)
            return true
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
            addImportedPreset(convertPromptFiles(conversionFiles, presetTemplate))
            return true
        }

        const conversionFile = conversionFiles[0]
        if(conversionFile.type !== 'NOTSUPPORTED'){
            addImportedPreset(convertPromptFiles(conversionFiles, presetTemplate))
            return true
        }

        const importedPreset = await forageStorage.decodeFile('json', files[0].data)
        if(isNovelAIPreset(importedPreset)){
            // NovelAI preset
            const pre = {...presetTemplate, ...importedPreset}
            const pr = structuredClone(prebuiltPresets.NAI)
            pr.temperature = pre.parameters.temperature * 100
            pr.maxResponse = pre.parameters.max_length
            pr.NAISettings.topK = pre.parameters.top_k
            pr.NAISettings.topP = pre.parameters.top_p
            pr.NAISettings.topA = pre.parameters.top_a
            pr.NAISettings.typicalp = pre.parameters.typical_p
            pr.NAISettings.tailFreeSampling = pre.parameters.tail_free_sampling
            pr.NAISettings.repetitionPenalty = pre.parameters.repetition_penalty
            pr.NAISettings.repetitionPenaltyRange = pre.parameters.repetition_penalty_range
            pr.NAISettings.repetitionPenaltySlope = pre.parameters.repetition_penalty_slope
            pr.NAISettings.frequencyPenalty = pre.parameters.repetition_penalty_frequency
            pr.NAISettings.repostitionPenaltyPresence = pre.parameters.repetition_penalty_presence
            pr.PresensePenalty = pre.parameters.repetition_penalty_presence * 100
            pr.NAISettings.cfg_scale = pre.parameters.cfg_scale
            pr.NAISettings.mirostat_lr = pre.parameters.mirostat_lr
            pr.NAISettings.mirostat_tau = pre.parameters.mirostat_tau
            pr.name = pre.name ?? "Imported"
            addImportedPreset(pr)
            return true
        }

        if(!isRisuPreset(importedPreset)){
            throw new Error(`Unsupported prompt preset format: ${conversionFile.name}`)
        }
        const hasPromptTemplate = Object.prototype.hasOwnProperty.call(importedPreset, 'promptTemplate')
        addImportedPreset({...presetTemplate, ...importedPreset}, hasPromptTemplate)
        return true
    } catch(error){
        alertError(error)
        return false
    }
}
