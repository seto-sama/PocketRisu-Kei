import { isPlainObject, valuesEqual } from '../../../shared/guardedDelta.mjs'

/** Lists the keys whose fields were filtered on read, so passing the result back cannot delete the rest. */
export const partialKeysField = '__partialKeys'

const entryIdFields: Record<string, string> = { characters: 'chaId', modules: 'id' }

type FieldLists = Record<string, string[]>
export type DatabaseFieldFilter = { include?: FieldLists; exclude?: FieldLists }

type DatabasePath = [string, ...(string | number)[]]
type PatchEntry = { path: DatabasePath; value: unknown }
export type DatabasePatch = { tests: PatchEntry[]; writes: PatchEntry[] }

function isJsonValue(value: unknown): boolean {
  try {
    return JSON.stringify(value) !== undefined
  } catch {
    return false
  }
}

/** Reject typos instead of returning the fields the plugin meant to leave out. */
export function parseFieldFilter(options: unknown, allowedKeys: readonly string[]): DatabaseFieldFilter {
  if (options == null) return {}
  if (!isPlainObject(options)) throw new Error('getDatabase expects options to be an object')
  for (const [kind, lists] of Object.entries(options)) {
    if (kind !== 'include' && kind !== 'exclude') {
      throw new Error(`getDatabase does not support the "${kind}" option: use "include" or "exclude"`)
    }
    if (lists == null) continue
    if (!isPlainObject(lists)) throw new Error(`getDatabase expects "${kind}" to map database keys to field names`)
    for (const [key, fields] of Object.entries(lists)) {
      if (!allowedKeys.includes(key)) throw new Error(`getDatabase cannot filter "${key}": it is not an allowed key`)
      if (fields == null) continue
      if (!Array.isArray(fields) || !fields.every(field => typeof field === 'string')) {
        throw new Error(`getDatabase expects "${kind}" for "${key}" to be an array of field names`)
      }
    }
  }
  return options
}

/** Returns the same value when the filter removes nothing. */
export function filterFields(key: string, value: unknown, { include, exclude }: DatabaseFieldFilter): unknown {
  const included = include?.[key]
  const excluded = exclude?.[key]
  if (!included && !excluded) return value
  const keeps = (field: string) =>
    field === entryIdFields[key] || (included ? included.includes(field) : !excluded.includes(field))
  let removed = false
  const pick = (item: unknown) => {
    if (!isPlainObject(item)) return item
    const fields = Object.keys(item)
    const kept = fields.filter(keeps)
    if (kept.length < fields.length) removed = true
    return Object.fromEntries(kept.map(field => [field, item[field]]))
  }
  const filtered = Array.isArray(value) ? value.map(pick) : pick(value)
  return removed ? filtered : value
}

export function omitPartialKeys(db: Record<string, unknown>): Record<string, unknown> {
  const { [partialKeysField]: partialKeys, ...complete } = db
  if (Array.isArray(partialKeys)) for (const key of partialKeys) delete complete[key]
  return complete
}

export function parseDatabasePatch(operations: unknown, allowedKeys: readonly string[]): DatabasePatch {
  if (!Array.isArray(operations)) throw new Error('patchDatabase expects an array of operations')
  const patch: DatabasePatch = { tests: [], writes: [] }
  for (const [index, operation] of operations.entries()) {
    const { op, path, value } = isPlainObject(operation) ? operation : {}
    if (op !== 'replace' && op !== 'test') {
      throw new Error(`patchDatabase operation ${index} needs "op" to be "replace" or "test"`)
    }
    if (!Array.isArray(path) || !path.every(part => typeof part === 'string' || Number.isInteger(part))) {
      throw new Error(`patchDatabase operation ${index} needs a "path" made of field names and array indexes`)
    }
    if (!allowedKeys.includes(path[0])) throw new Error(`patchDatabase does not support "${path[0]}"`)
    if (op === 'replace') {
      // Installing plugins needs its own consent.
      if (path[0] === 'plugins') throw new Error('patchDatabase cannot write "plugins"')
      if (!isJsonValue(value)) {
        throw new Error(`patchDatabase cannot write "${path.join('.')}": the value cannot be encoded as JSON`)
      }
    }
    const entries = op === 'test' ? patch.tests : patch.writes
    entries.push({ path: path as DatabasePath, value })
  }
  return patch
}

function hasMember(container: unknown, part: string | number): container is Record<string | number, unknown> {
  if (Array.isArray(container)) return typeof part === 'number' && part in container
  return isPlainObject(container) && Object.hasOwn(container, part)
}

function resolveTarget(db: object, path: DatabasePath) {
  let parent: unknown = db
  for (const part of path.slice(0, -1)) parent = hasMember(parent, part) ? parent[part] : undefined
  const key = path.at(-1)
  const exists = hasMember(parent, key)
  // Svelte state silently drops new fields that shadow an inherited member such as toString.
  if (!exists && (!isPlainObject(parent) || key in parent)) {
    throw new Error(`patchDatabase cannot find "${path.join('.')}"`)
  }
  return { parent: parent as Record<string | number, unknown>, key, exists }
}

export function assertPatchTests(db: object, operations: PatchEntry[]) {
  for (const { path, value } of operations) {
    const { parent, key, exists } = resolveTarget(db, path)
    if (!valuesEqual(exists ? parent[key] : undefined, value)) {
      throw new Error(`patchDatabase test failed at "${path.join('.')}"`)
    }
  }
}

export function applyDatabasePatch<T>(db: object, operations: PatchEntry[], install: () => T) {
  const restores: (() => void)[] = []
  try {
    for (const { path, value } of operations) {
      const { parent, key, exists } = resolveTarget(db, path)
      const previous = parent[key]
      restores.push(() => {
        if (exists) parent[key] = previous
        else delete parent[key]
      })
      parent[key] = value
    }
    return install()
  } catch (error) {
    for (const restore of restores.reverse()) restore()
    throw error
  }
}
