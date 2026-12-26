export interface PresetTag {
  id: string
  name: string
}
export interface PresetTagFields {
  tagIds?: string[]
}
type LegacyPresetTagFields = PresetTagFields & {
  folderId?: unknown
}

export const presetTagKeys = {
  botPresets: 'promptPresetTags',
  themePresets: 'themePresetTags',
  imageGenerationPresets: 'imageGenerationPresetTags',
  imageReferencePresets: 'imageReferencePresetTags',
  translatorPresets: 'translatorPresetTags',
  hypaV3Presets: 'hypaV3PresetTags',
  modelPresets: 'modelPresetTags',
  personas: 'personaTags',
  modules: 'moduleTags',
} as const
export type TaggedPresetList = keyof typeof presetTagKeys

export function normalizeTagIds(value: unknown): string[] | undefined {
  const values = typeof value === 'string' ? [value] : Array.isArray(value) ? value : []
  const normalized = [...new Set(values.filter((id): id is string => typeof id === 'string' && id.length > 0))]
  return normalized.length > 0 ? normalized : undefined
}

// Imports pass these through so normalizePresetTagFields can turn PocketRisu's folderId into tags.
export const importedTagFields = ['tagIds', 'folderId']

export function normalizePresetTagFields<T extends object>(value: T): T & PresetTagFields {
  const fields = value as T & LegacyPresetTagFields
  const tagIds = normalizeTagIds(fields.tagIds ?? fields.folderId)
  if (tagIds) fields.tagIds = tagIds
  else delete fields.tagIds
  delete fields.folderId
  return fields
}

export function removePresetTag(tagIds: string[] | undefined, tagId: string): string[] | undefined {
  const next = tagIds?.filter(id => id !== tagId)
  return next?.length ? next : undefined
}

export function togglePresetTag(tagIds: string[] | undefined, tagId: string | undefined): string[] | undefined {
  if (!tagId) return undefined
  return tagIds?.includes(tagId) ? removePresetTag(tagIds, tagId) : [...(tagIds ?? []), tagId]
}

export function toggleItemTag<T extends PresetTagFields>(items: T[], index: number, tagId: string | undefined): T[] {
  if (!items[index]) return items
  return items.map((item, itemIndex) =>
    itemIndex === index ? { ...item, tagIds: togglePresetTag(item.tagIds, tagId) } : item,
  )
}

export function removeTagFromItems<T extends PresetTagFields>(items: T[], tagId: string): T[] {
  return items.map(item => ({ ...item, tagIds: removePresetTag(item.tagIds, tagId) }))
}

function normalizePresetTagBindings(value: unknown): Record<string, string[]> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(
    Object.entries(value)
      .map(([id, tagIds]) => [id, normalizeTagIds(tagIds)] as const)
      .filter((entry): entry is readonly [string, string[]] => !!entry[1]),
  )
}

const LEGACY_TAG_COLLECTIONS = [
  ['promptPresetTags', 'promptPresetFolders'],
  ['themePresetTags', 'themePresetFolders'],
  ['imageGenerationPresetTags', 'imageGenerationPresetFolders'],
  ['imageStylePresetTags', 'imageStylePresetFolders'],
  ['translatorPresetTags', 'translatorPresetFolders'],
  ['hypaV3PresetTags', 'hypaV3PresetFolders'],
  ['modelPresetTags', 'modelPresetFolders'],
  ['personaTags', 'personaFolders'],
  ['moduleTags', 'moduleFolders'],
] as const

export function normalizePresetTags(collection: unknown) {
  if (!Array.isArray(collection)) return
  for (const item of collection) {
    if (item && typeof item === 'object') normalizePresetTagFields(item)
  }
}

export function normalizePresetTagState(value: object): void {
  const target = value as Record<string, unknown>
  for (const [tagKey, folderKey] of LEGACY_TAG_COLLECTIONS) {
    const current = target[tagKey]
    const legacy = target[folderKey]
    target[tagKey] = Array.isArray(current) ? current : Array.isArray(legacy) ? legacy : []
    delete target[folderKey]
  }
  for (const key of ['botPresets', 'themePresets', 'hypaV3Presets', 'modelPresets', 'personas', 'modules']) {
    normalizePresetTags(target[key])
  }
  target.imageStylePresetTagBindings = normalizePresetTagBindings(
    target.imageStylePresetTagBindings ?? target.imageStylePresetFolderBindings,
  )
  delete target.imageStylePresetFolderBindings
}
