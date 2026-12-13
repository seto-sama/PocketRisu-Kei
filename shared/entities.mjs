import { createDelta, applyDelta } from './guardedDelta.mjs'
import { chatToStub } from './chatShape.mjs'

/** @typedef {{ kind: string, field?: string, id?: string }} EntityTarget */
/** @typedef {{ target: EntityTarget, value: any }} EntityEntry */

export const collectionFields = {
    botPresets: ['presets', 'bot'], themePresets: ['presets', 'theme'],
    togglePresets: ['presets', 'toggle'], imageGenerationPresets: ['presets', 'image-generation'],
    imageStylePresets: ['presets', 'image-style'], imageReferencePresets: ['presets', 'image-reference'],
    translatorPresets: ['presets', 'translator'], hypaV3Presets: ['presets', 'hypa-v3'],
    modelPresets: ['presets', 'model'], modules: ['modules'],
    plugins: ['plugins', 'legacy', 'name'], pluginV2: ['plugins', 'v2', 'name'], personas: ['personas'],
}

export function collectionIdentity(field) { return collectionFields[field]?.[2] ?? 'id' }

export function entityKey(target) {
    if (!target || typeof target !== 'object') throw new TypeError('Invalid entity target')
    switch (target.kind) {
        case 'settings': case 'character-index': case 'plugin-storage': return target.kind
        case 'collection':
            if (Object.hasOwn(collectionFields, target.field)) return JSON.stringify([target.kind, target.field])
            break
        case 'character':
            if (typeof target.id === 'string' && target.id) return JSON.stringify([target.kind, target.id])
    }
    throw new TypeError('Invalid entity target')
}

/** @returns {EntityEntry[]} */
export function databaseToEntities(database) {
    const { characters = [], pluginCustomStorage, ...fields } = database ?? {}
    const entries = []
    const settings = {}
    for (const [field, value] of Object.entries(fields)) {
        if (Object.hasOwn(collectionFields, field)) entries.push({ target: { kind: 'collection', field }, value })
        else Object.defineProperty(settings, field, { value, enumerable: true, configurable: true, writable: true })
    }
    entries.unshift({ target: { kind: 'settings' }, value: settings })
    entries.push({ target: { kind: 'character-index' }, value: characters.map(({ chaId }) => ({ chaId })) })
    for (const character of characters) entries.push({ target: { kind: 'character', id: character.chaId }, value: character })
    if (pluginCustomStorage !== undefined) entries.push({ target: { kind: 'plugin-storage' }, value: pluginCustomStorage })
    return entries
}

export function databaseToInitialEntities(database) {
    const chats = []
    const entries = databaseToEntities(database).map(entry => {
        if (entry.target.kind !== 'character') return entry
        const character = entry.value
        for (const chat of character.chats ?? []) {
            if (Array.isArray(chat.message)) chats.push({ characterId: character.chaId, chatId: chat.id, chat })
        }
        return { target: entry.target, value: { ...character,
            chats: (character.chats ?? []).map(chat => chatToStub({ ...chat, _stub: false })),
        } }
    })
    return { entries, chats }
}

/** @param {EntityEntry[]} entries */
export function entitiesToDatabase(entries) {
    const byKey = new Map(entries.map(entry => [entityKey(entry.target), entry.value]))
    const result = { ...(byKey.get('settings') ?? {}) }
    for (const { target, value } of entries) {
        if (target.kind === 'collection' && value !== undefined) result[target.field] = value
    }
    if (byKey.has('plugin-storage') && byKey.get('plugin-storage') !== undefined) result.pluginCustomStorage = byKey.get('plugin-storage')
    result.characters = (byKey.get('character-index') ?? [])
        .map(({ chaId }) => byKey.get(entityKey({ kind: 'character', id: chaId }))).filter(Boolean)
    return result
}

export function createEntityDelta(before, after, target) {
    return createDelta(before === undefined ? {} : { value: before }, after === undefined ? {} : { value: after }, {
        preferredIdentity: target?.kind === 'collection' ? collectionIdentity(target.field) : undefined,
    })
}

export function applyEntityDelta(value, changes) {
    return applyDelta(value === undefined ? {} : { value }, changes).value
}

/** @param {EntityEntry[]} baseline
 * @param {EntityEntry[]} updates
 * @returns {EntityEntry[]}
 */
export function mergeEntityEntries(baseline, updates) {
    const entries = new Map(baseline.map(entry => [entityKey(entry.target), entry]))
    for (const entry of updates) entries.set(entityKey(entry.target), entry)
    return [...entries.values()]
}

export function entityToFields(target, value) {
    if (target.kind === 'settings') return value ?? {}
    if (target.kind === 'character') return { characters: value ? [value] : [] }
    if (target.kind === 'character-index') return { characters: value ?? [] }
    const field = target.kind === 'collection' ? target.field : 'pluginCustomStorage'
    return value === undefined ? {} : { [field]: value }
}

/** @param {EntityEntry[]} before
 * @param {EntityEntry[]} after
 */
export function diffEntities(before, after) {
    const previous = new Map(before.map(entry => [entityKey(entry.target), entry]))
    const next = new Map(after.map(entry => [entityKey(entry.target), entry]))
    const operations = []
    for (const key of new Set([...previous.keys(), ...next.keys()])) {
        const old = previous.get(key), current = next.get(key)
        const changes = createEntityDelta(old?.value, current?.value, (current ?? old).target)
        if (changes.length) operations.push({ target: (current ?? old).target, changes })
    }
    return operations
}
