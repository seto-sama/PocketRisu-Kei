import type { Database } from '../storage/databaseTypes'
import { syncCurrentTranslatorPresetToLegacyFields } from '../translator/presets'
import { clonePresetWithNewId, duplicatePresetItem, type PresetCollectionResult } from './collection'

export const presetSelectionKeys = {
  personas: 'selectedPersona',
  themePresets: 'themePresetsId',
  hypaV3Presets: 'hypaV3PresetId',
  translatorPresets: 'translatorPresetId',
  imageGenerationPresets: 'imageGenerationPresetId',
  ttsPresets: 'ttsPresetId',
} as const

export type IndexedPresetList = keyof typeof presetSelectionKeys
export type IndexedPreset<K extends IndexedPresetList> = Database[K][number]
type IndexedPresetState<K extends IndexedPresetList> = Pick<Database, K | (typeof presetSelectionKeys)[K]>

export function selectIndexedPreset<K extends IndexedPresetList>(
  db: IndexedPresetState<K>,
  list: K,
  index: number,
): void {
  Object.assign(db, { [presetSelectionKeys[list]]: index })
  if (list === 'translatorPresets') syncCurrentTranslatorPresetToLegacyFields(db as Database)
}

export function commitIndexedPresets<K extends IndexedPresetList>(
  db: IndexedPresetState<K>,
  list: K,
  result: PresetCollectionResult<IndexedPreset<K>>,
): boolean {
  if (!result.changed) return false
  Object.assign(db, { [list]: result.items })
  selectIndexedPreset(db, list, result.selectedIndex)
  return true
}

export function duplicateIndexedPreset<K extends IndexedPresetList>(
  db: IndexedPresetState<K>,
  list: K,
  index: number,
  copyLabel: string,
): IndexedPreset<K> | undefined {
  const result = duplicatePresetItem(db[list] as IndexedPreset<K>[], index, source => ({
    ...clonePresetWithNewId(source),
    name: `${source.name} ${copyLabel}`,
  }))
  commitIndexedPresets(db, list, result)
  return result.item
}
