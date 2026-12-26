import persistenceShape from '../../../shared/persistenceShape.json' with { type: 'json' }

/** One ownership manifest is consumed by both browser and Node persistence. */
const nonPersistentCharacterFields = new Set(persistenceShape.legacyCharacterFields)
const serverOwnedCharacterFields = new Set(persistenceShape.serverOwnedCharacterFields)
const serverOwnedRootFields = persistenceShape.serverOwnedRootFields as Record<string, string[]>

function getServerOwnedRootFields(key: string) {
  return Object.hasOwn(serverOwnedRootFields, key) ? serverOwnedRootFields[key] : undefined
}

export function isClientWritableCharacterField(key: string): boolean {
  return !nonPersistentCharacterFields.has(key) && !serverOwnedCharacterFields.has(key)
}

export function characterToPersistentShape<T extends object>(character: T): Omit<T, 'chatPage'> {
  const persistent = { ...character }
  for (const key of nonPersistentCharacterFields) delete persistent[key]
  return persistent
}

/** Read only browser-owned root values inside a reactive dependency tracker. */
export function visitClientWritableRootValues(key: string, value: unknown, visit: (value: unknown) => void) {
  const serverOwned = getServerOwnedRootFields(key)
  if (!serverOwned || !value || typeof value !== 'object') {
    visit(value)
    return
  }
  for (const staticsKey of Object.keys(value)) {
    if (!serverOwned.includes(staticsKey)) visit(value[staticsKey])
  }
}

/** Keep server-owned values fixed to the patch baseline while diffing; new entities have no baseline. */
function restoreServerFields<T extends object>(next: T, fields: Iterable<string>, baseline: object | undefined): T {
  for (const field of fields) {
    if (baseline && Object.hasOwn(baseline, field)) next[field] = baseline[field]
    else delete next[field]
  }
  return next
}

export function rootValueWithServerBaseline(key: string, value: unknown, baseline: object | undefined) {
  const serverOwned = getServerOwnedRootFields(key)
  if (!serverOwned) return value
  return restoreServerFields(value && typeof value === 'object' ? { ...value } : {}, serverOwned, baseline)
}

export function characterWithServerBaseline(character: object, baseline: object | undefined) {
  return restoreServerFields(characterToPersistentShape(character), serverOwnedCharacterFields, baseline)
}
