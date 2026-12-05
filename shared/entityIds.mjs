export class EntityIdValidationError extends Error {
    constructor(message) {
        super(message)
        this.name = 'EntityIdValidationError'
    }
}

export function createEntityId() {
    return globalThis.crypto.randomUUID()
}

function collectIds(items, key, allowMissing, reservedIds = []) {
    if (!Array.isArray(items)) throw new EntityIdValidationError('Expected an entity array')
    const ids = new Set(reservedIds)
    for (const item of items) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
            throw new EntityIdValidationError('Expected an entity object')
        }
        const id = item[key]
        if (allowMissing && (id == null || id === '')) continue
        if (typeof id !== 'string' || !id) {
            throw new EntityIdValidationError(`Entity ${key} must be a non-empty string`)
        }
        if (ids.has(id)) throw new EntityIdValidationError(`Duplicate entity ID: ${id}`)
        ids.add(id)
    }
}

export function assertUniqueEntityIds(items, key = 'id') {
    collectIds(items, key, false)
}

export function ensureUniqueEntityIds(items, createId = createEntityId, key = 'id', reservedIds = []) {
    collectIds(items, key, true, reservedIds)
    let changed = false
    for (const item of items) {
        if (!item[key]) {
            item[key] = createId()
            changed = true
        }
    }
    return changed
}

const presetCollections = [
    'botPresets', 'themePresets', 'imageGenerationPresets', 'translatorPresets',
    'hypaV3Presets', 'modelPresets', 'ttsPresets', 'personas', 'imageReferencePresets',
]

function visitPresetIds(database, visit) {
    for (const field of presetCollections) {
        if (database?.[field] == null) continue
        try {
            visit(database[field])
        } catch (error) {
            if (error instanceof EntityIdValidationError) error.message = `${field}: ${error.message}`
            throw error
        }
    }
}

function visitDatabaseIds(database, visit) {
    visitPresetIds(database, visit)
    if (database?.characters != null) {
        visit(database.characters, 'chaId')
        for (const character of database.characters) {
            if (character.chats != null) visit(character.chats)
        }
    }
}

export function ensureDatabasePresetIds(database) {
    visitPresetIds(database, ensureUniqueEntityIds)
    return database
}

export function ensureDatabaseIds(database) {
    visitDatabaseIds(database, (items, key) => ensureUniqueEntityIds(items, createEntityId, key))
    return database
}

export function assertDatabaseIds(database) {
    visitDatabaseIds(database, assertUniqueEntityIds)
    return database
}
