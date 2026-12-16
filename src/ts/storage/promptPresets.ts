import { defaultJailbreak, defaultMainPrompt } from './defaultPrompts'
import { cloneStoredValue } from './cloneStoredValue'
import type { PromptItem, PromptRole } from '../process/prompt'
import { clonePresetWithNewId, presetSettingKeys } from '../preset/collection'
import type { Database, botPreset, FormatingOrderItem } from './databaseTypes'

function normalizePromptRole(role: unknown): PromptRole {
    if (role === 'user' || role === 'bot' || role === 'system') {
        return role
    }
    if (role === 'assistant' || role === 'char') {
        return 'bot'
    }
    return 'system'
}

function normalizeCacheRole(role: unknown): 'user' | 'assistant' | 'system' | 'all' {
    if (role === 'user' || role === 'assistant' || role === 'system' || role === 'all') {
        return role
    }
    if (role === 'bot' || role === 'char') {
        return 'assistant'
    }
    return 'all'
}

export function normalizeSystemRoleReplacement(role: unknown): 'user' | 'assistant' {
    return role === 'assistant' ? 'assistant' : 'user'
}

const DEFAULT_PROMPT_FORMAT_ORDER: readonly FormatingOrderItem[] = [
    'main',
    'description',
    'personaPrompt',
    'chats',
    'lastChat',
    'jailbreak',
    'lorebook',
    'globalNote',
    'authorNote',
]

type LegacyPromptTemplateSource = Partial<Pick<botPreset, 'mainPrompt' | 'jailbreak' | 'globalNote' | 'formatingOrder'>>
type ImportedPromptItem = { type: string; type2?: string; role?: string; name?: string }

function legacyTextToPromptItems(
    text: string,
    type: 'plain' | 'jailbreak',
    type2: 'main' | 'globalNote' | 'normal',
): PromptItem[] {
    const roleText = text.startsWith('@@') ? text : `@@system\n${text}`
    const parts = roleText.split(/@@@?(user|assistant|system)\n/)
    const items: PromptItem[] = []

    for (let index = 1; index < parts.length; index += 2) {
        items.push({
            type,
            type2,
            text: parts[index + 1]?.trim() ?? '',
            role: normalizePromptRole(parts[index]),
        })
    }

    return items
}

function createPromptTemplateFromLegacy(source: LegacyPromptTemplateSource = {}): PromptItem[] {
    const mainPrompt = typeof source.mainPrompt === 'string' ? source.mainPrompt : defaultMainPrompt
    const jailbreak = typeof source.jailbreak === 'string' ? source.jailbreak : defaultJailbreak
    const globalNote = typeof source.globalNote === 'string' ? source.globalNote : ''
    const formatOrder = Array.isArray(source.formatingOrder) ? source.formatingOrder : DEFAULT_PROMPT_FORMAT_ORDER
    const template: PromptItem[] = []

    for (const item of formatOrder) {
        switch (item) {
            case 'main':
                template.push(...legacyTextToPromptItems(mainPrompt, 'plain', 'main'))
                break
            case 'description':
                template.push({ type: 'description' })
                break
            case 'personaPrompt':
                template.push({ type: 'persona' })
                break
            case 'chats':
                template.push({ type: 'chat', rangeStart: 0, rangeEnd: -1 })
                break
            case 'lastChat':
                template.push({ type: 'chat', rangeStart: -1, rangeEnd: 'end' })
                break
            case 'jailbreak':
                template.push(...legacyTextToPromptItems(jailbreak, 'jailbreak', 'normal'))
                break
            case 'lorebook':
                template.push({ type: 'lorebook' })
                break
            case 'globalNote':
                template.push(...legacyTextToPromptItems(globalNote, 'plain', 'globalNote'))
                break
            case 'authorNote':
                template.push({ type: 'authornote' })
                break
            case 'postEverything':
                template.push({ type: 'postEverything' })
                break
        }
    }

    return template
}

export function normalizePromptTemplate(
    template: PromptItem[] | null | undefined,
    legacySource: LegacyPromptTemplateSource = {},
): PromptItem[] {
    // An explicit empty template means "No Format".
    if (!Array.isArray(template)) {
        return createPromptTemplateFromLegacy(legacySource)
    }
    const normalized = cloneStoredValue(template)
    for (const item of normalized as ImportedPromptItem[]) {
        if (!item || typeof item !== 'object') continue
        if (item.type === 'cot') {
            item.type = 'plain'
            item.type2 ??= 'normal'
            item.name ||= 'CoT'
        }
        switch (item.type) {
            case 'plain':
            case 'jailbreak':
                item.role = normalizePromptRole(item.role)
                break
            case 'persona':
            case 'description':
            case 'authornote':
            case 'memory':
            case 'lorebook':
                if (item.role != null) item.role = normalizePromptRole(item.role)
                break
            case 'cache':
                item.role = normalizeCacheRole(item.role)
                break
        }
    }
    return normalized
}

export const presetTemplate = {
    id: '',
    name: 'New Preset',
    mainPrompt: defaultMainPrompt,
    jailbreak: defaultJailbreak,
    globalNote: '',
    temperature: 80,
    maxContext: 4000,
    maxResponse: 500,
    frequencyPenalty: 70,
    PresensePenalty: 70,
    formatingOrder: [...DEFAULT_PROMPT_FORMAT_ORDER],
    promptTemplate: createPromptTemplateFromLegacy(),
    currentPluginProvider: '',
    bias: [],
    top_p: 1,
    promptSettings: {
        assistantPrefill: '',
        sendChatAsSystem: false,
    },
    repetition_penalty: 1,
    min_p: 0,
    top_a: 0,
    customPromptTemplateToggle: '',
    templateDefaultVariables: '',
    moduleIntergration: '',
    hypaPresetIntegration: '',
    top_k: 0,
    jsonSchemaEnabled: false,
    jsonSchema: '',
    strictJsonSchema: true,
    extractJson: '',
    systemContentReplacement: 'system: {{slot}}',
    systemRoleReplacement: 'user',
    customFlags: [],
    enableCustomFlags: false,
    regex: [],
    reasonEffort: 0,
    thinkingTokens: null,
    verbosity: 1,
} satisfies botPreset

const promptPresetFieldPairs = presetSettingKeys(presetTemplate)
    .filter(key => key !== 'promptTemplate')
    .map(key => {
        if (key === 'regex') return [key, 'presetRegex'] as const
        if (key === 'reasonEffort') return [key, 'reasoningEffort'] as const
        return [key, key] as const
    })

type PromptFields = Partial<Record<(typeof promptPresetFieldPairs)[number][number], unknown>>

export function createBotPresetTemplate(): botPreset {
    return clonePresetWithNewId(presetTemplate)
}

export function normalizePromptPresets(data: Database) {
    // Read legacy text and order before filling any missing fields.
    data.promptTemplate = normalizePromptTemplate(data.promptTemplate, data)
    const target: PromptFields = data
    for (const [presetKey, dbKey] of promptPresetFieldPairs) {
        target[dbKey] ??= cloneStoredValue(presetTemplate[presetKey])
    }
    if (typeof data.top_p !== 'number') data.top_p = presetTemplate.top_p
    data.systemRoleReplacement = normalizeSystemRoleReplacement(data.systemRoleReplacement)
    if (!data.formatingOrder.includes('personaPrompt')) {
        data.formatingOrder.splice(data.formatingOrder.indexOf('main'), 0, 'personaPrompt')
    }
    if (data.botPresets == null) {
        const preset = createBotPresetTemplate()
        preset.name = 'Default'
        data.botPresets = [preset]
    } else {
        for (const preset of data.botPresets) {
            preset.promptTemplate = normalizePromptTemplate(preset.promptTemplate, preset)
        }
    }
}

export function findPromptPresetIndex(db: Database, id: string) {
    if (!id || !Array.isArray(db.botPresets)) return -1
    return db.botPresets.findIndex(preset => preset?.id === id)
}

export function savePromptPreset(db: Database) {
    const index = findPromptPresetIndex(db, db.activePromptPresetId)
    if (index < 0) return
    const saved = {
        ...db.botPresets[index],
        promptTemplate: normalizePromptTemplate(db.promptTemplate, db),
        // Older clients read these global parameters from the preset.
        seperateParametersEnabled: db.seperateParametersEnabled ?? false,
        seperateParameters: cloneStoredValue(db.seperateParameters),
        seperateModelsForAxModels: false,
        seperateModels: null,
    } satisfies botPreset
    const target: PromptFields = saved
    for (const [presetKey, dbKey] of promptPresetFieldPairs) {
        target[presetKey] = cloneStoredValue(db[dbKey])
    }
    db.botPresets[index] = saved
}

export function applyHypaPresetIntegration(db: Database) {
    const name = db.hypaPresetIntegration
    if (!name) return
    const index = db.hypaV3Presets.findIndex(preset => preset.name === name)
    if (index >= 0) db.hypaV3PresetId = index
}

export function setPreset(db: Database, preset: botPreset) {
    const target: PromptFields = db
    for (const [presetKey, dbKey] of promptPresetFieldPairs) {
        target[dbKey] = cloneStoredValue(preset[presetKey] ?? presetTemplate[presetKey])
    }
    db.promptTemplate = normalizePromptTemplate(preset.promptTemplate, preset)
    applyHypaPresetIntegration(db)
    return db
}
