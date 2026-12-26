export class EntityIdValidationError extends Error {
  constructor(message) {
    super(message)
    this.name = 'EntityIdValidationError'
  }
}

export function createEntityId() {
  return globalThis.crypto.randomUUID()
}

function registerId(ids, key, id) {
  if (typeof id !== 'string' || !id) throw new EntityIdValidationError(`Entity ${key} must be a non-empty string`)
  if (ids.has(id)) throw new EntityIdValidationError(`Duplicate entity ID: ${id}`)
  ids.add(id)
}

function collectIds(items, key, missing, reservedIds) {
  if (!Array.isArray(items)) throw new EntityIdValidationError('Expected an entity array')
  const ids = new Set(reservedIds)
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new EntityIdValidationError('Expected an entity object')
    }
    const id = item[key]
    if (missing && (id == null || id === '')) missing.push(item)
    else registerId(ids, key, id)
  }
  return ids
}

export function assertUniqueEntityIds(items, key = 'id', { allowMissing = false } = {}) {
  collectIds(items, key, allowMissing ? [] : null)
}

export function ensureUniqueEntityIds(items, createId = createEntityId, key = 'id', reservedIds = []) {
  const missing = []
  const ids = collectIds(items, key, missing, reservedIds)
  if (!missing.length) return false
  // Check generated IDs against existing and reserved ones before mutating any item.
  const assigned = missing.map(() => {
    const id = createId()
    registerId(ids, key, id)
    return id
  })
  missing.forEach((item, index) => {
    item[key] = assigned[index]
  })
  return true
}

const presetCollections = [
  'botPresets',
  'themePresets',
  'imageGenerationPresets',
  'translatorPresets',
  'hypaV3Presets',
  'modelPresets',
  'ttsPresets',
  'personas',
  'imageReferencePresets',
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
