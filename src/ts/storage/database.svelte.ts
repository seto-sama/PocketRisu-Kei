import { getEnabledModules } from '../process/moduleSelection'
import { parseToggleSyntax } from '../util/toggleSyntax'
import { getChatPage, initializeChatSelection } from './chatSelection.svelte'
import { emptyModelBinding } from '../preset/types'
import { isChatStub } from './chatStub'
import { clonePresetWithNewId, duplicatePresetItem } from '../preset/collection'
import { normalizePromptPresetSelection } from '../../../shared/promptPresetSelection.mjs'
import { migrateDatabaseTriggers } from '../process/triggerDeprecatedV2Migration'
import { logRemovedTriggerCode } from '../triggerCodeLog'
import { DBState, selIdState } from '../stores.svelte'
import { changeLanguage } from '../../lang'
import { createEntityId, ensureDatabaseIds, ensureUniqueEntityIds } from '../id'
import { normalizePresetTagState } from '../preset/tags'
import type { Database, botPreset } from './databaseTypes'
import type { Chat, character, folder } from './chatTypes'
import { applyDatabaseDefaults } from './databaseDefaults'
import { findPromptPresetIndex, savePromptPreset, setPreset } from './promptPresets'
import { applyThemePreset, saveThemePreset } from './themePresets'

export type * from './databaseTypes'
export type * from './chatTypes'
export { isChatStub }
export { pocketKeiVer } from '../version'
export { normalizePersonaSelection } from './databaseDefaults'
export {
    normalizePromptTemplate,
    normalizeSystemRoleReplacement,
    presetTemplate,
    createBotPresetTemplate,
    applyHypaPresetIntegration,
    setPreset,
} from './promptPresets'
export {
    themePresetTemplate,
    normalizeTheme,
    supportsCustomChatBackdrop,
    getStickyChatToolbarVariant,
    type StickyChatToolbarVariant,
} from './themePresets'

export function setDatabase(data: Database) {
    installDatabase(data, true)
}

export function setDatabaseLite(data: Database) {
    installDatabase(data, false)
}

function installDatabase(data: Database, full: boolean) {
    ensureDatabaseIds(data)
    normalizePresetTagState(data)
    if (full) {
        applyDatabaseDefaults(data)
        changeLanguage(data.language)
    }
    logRemovedTriggerCode(migrateDatabaseTriggers(data))
    normalizePromptPresetSelection(data)
    for (const character of data.characters ?? []) {
        initializeChatSelection(character)
        for (const chat of character.chats ?? []) {
            if (!isChatStub(chat)) normalizeChat(chat)
        }
    }
    DBState.db = data
}

export function normalizeChat(chat: Partial<Chat>): Chat {
    if (!Array.isArray(chat.message)) chat.message = []
    ensureUniqueEntityIds(chat.message, createEntityId, 'chatId')
    if (typeof chat.note !== 'string') chat.note = ''
    if (typeof chat.name !== 'string') chat.name = ''
    if (!Array.isArray(chat.localLore)) chat.localLore = []
    return chat as Chat
}

export function purgeUnsupportedGroupChats(db: Database): number {
    const before = db.characters.length
    db.characters = db.characters.filter((char: { type?: string }) => char?.type !== 'group')
    if (db.characterOrder?.length) {
        const validIds = new Set(db.characters.map(char => char.chaId))
        const nextOrder: (string | folder)[] = []
        for (const entry of db.characterOrder) {
            if (typeof entry === 'string') {
                if (validIds.has(entry)) {
                    nextOrder.push(entry)
                }
                continue
            }
            const data = entry.data.filter(id => validIds.has(id))
            if (data.length > 0) {
                nextOrder.push({ ...entry, data })
            }
        }
        db.characterOrder = nextOrder
    }
    return before - db.characters.length
}

interface GetDatabaseOptions {
    snapshot?: boolean
}

export function getDatabase(options: GetDatabaseOptions = {}): Database {
    return options.snapshot ? ($state.snapshot(DBState.db) as Database) : DBState.db
}

export function getCurrentCharacter(options: GetDatabaseOptions = {}): character {
    return getCharacterByIndex(selIdState.selId, options)
}

export function getCharacterByIndex(
    index: number,
    options: GetDatabaseOptions & { omitChats?: boolean } = {},
): character {
    const db = getDatabase()
    db.characters ??= []
    const char = db.characters[index]
    if (!options.snapshot || !char) return char
    return $state.snapshot(options.omitChats ? { ...char, chats: [] } : char) as character
}

export function setCharacterByIndex(index: number, char: character) {
    initializeChatSelection(char, true)
    DBState.db.characters ??= []
    DBState.db.characters[index] = char
}

export function getCurrentChat() {
    const char = getCurrentCharacter()
    return char?.chats[getChatPage(char)]
}

export function newChatModelDefaults(): Pick<Chat, 'modelBinding'> {
    const binding = getDatabase().defaultModelBinding
    return { modelBinding: binding ? $state.snapshot(binding) : emptyModelBinding() }
}

export function getToggleTemplate(db = getDatabase(), char = getCurrentCharacter(), chat = getCurrentChat()): string {
    const moduleToggleTemplate = getEnabledModules(db, char, chat)
        .map(module => module.customModuleToggle ?? '')
        .filter(Boolean)
        .join('\n')
    return `${db.customPromptTemplateToggle ?? ''}\n${moduleToggleTemplate}\n${char?.customModuleToggle ?? ''}`
}

function getToggleDefaults(
    db = getDatabase(),
    char = getCurrentCharacter(),
    chat = getCurrentChat(),
): Record<string, string> {
    const defaults: Record<string, string> = {}
    for (const { type, key } of parseToggleSyntax(getToggleTemplate(db, char, chat))) {
        if (type === undefined || type === 'select') defaults[`toggle_${key}`] = '0'
        if (type === 'text' || type === 'textarea') defaults[`toggle_${key}`] = ''
    }
    return defaults
}

export function initializeToggleValues(
    db = getDatabase(),
    char = getCurrentCharacter(),
    chat = getCurrentChat(),
): void {
    for (const [key, value] of Object.entries(getToggleDefaults(db, char, chat))) {
        db.globalChatVariables[key] ??= value
    }
}

function snapshotToggleValues(db: Database): Record<string, string> {
    const values = getToggleDefaults(db)
    for (const [key, value] of Object.entries(db.globalChatVariables)) {
        if (key.startsWith('toggle_') && value !== undefined) {
            values[key] = value
        }
    }
    return values
}

export function snapshotCurrentToggleValues(db = getDatabase()): Record<string, string> {
    const values = getToggleDefaults(db)
    for (const key of Object.keys(values)) values[key] = db.globalChatVariables[key] ?? values[key]
    return values
}

export function applyToggleValues(values: Record<string, string>, db = getDatabase()): void {
    Object.assign(db.globalChatVariables, getToggleDefaults(db), values)
}

export function saveTogglesToChat(): void {
    const db = getDatabase()
    if (db.disableToggleBinding) return
    const chat = getCurrentChat()
    if (!chat) return
    const values = snapshotToggleValues(db)
    Object.assign(db.globalChatVariables, values)
    chat.savedToggleValues = values
}

export function loadTogglesFromChat(chat: Chat): void {
    const db = getDatabase()
    if (db.disableToggleBinding || !chat?.savedToggleValues) return
    Object.assign(db.globalChatVariables, chat.savedToggleValues)
    initializeToggleValues(db, getCurrentCharacter(), chat)
}

export function getActiveBotPreset(): botPreset | null {
    return getBotPresetById(getDatabase().activePromptPresetId)
}

export function getBotPresetById(id: string): botPreset | null {
    const db = getDatabase()
    const index = findPromptPresetIndex(db, id)
    return index < 0 ? null : db.botPresets[index]
}

export function saveCurrentPreset() {
    savePromptPreset(getDatabase())
}

export function copyPreset(index: number) {
    const db = getDatabase()
    savePromptPreset(db)
    const result = duplicatePresetItem(db.botPresets, index, source => {
        const copy = clonePresetWithNewId(source)
        copy.name += ' Copy'
        return copy
    })
    if (result.changed) db.botPresets = result.items
    return result.item?.id
}

export function changeToPreset(id: string) {
    const db = getDatabase()
    const index = findPromptPresetIndex(db, id)
    if (index < 0) return
    savePromptPreset(db)
    db.activePromptPresetId = id
    setPreset(db, db.botPresets[index])
    const chat = getCurrentChat()
    if (chat) loadTogglesFromChat(chat)
}

export function saveCurrentThemePreset(db: Database = getDatabase()) {
    saveThemePreset(db)
}

export function changeToThemePreset(id = 0, saveCurrent = true) {
    const db = getDatabase()
    if (saveCurrent) saveThemePreset(db)
    applyThemePreset(db, id)
}
