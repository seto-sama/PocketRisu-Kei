import { normalizePresetTagFields, type PresetTagFields } from 'src/ts/preset/tags'
import { normalizePresetIndex } from 'src/ts/preset/collection'
import { createEntityId } from 'src/ts/id'
import { isRecord } from '../util/isRecord'
import { sanitizeFileName } from 'src/ts/download'

export interface TranslatorPreset extends PresetTagFields {
  id: string
  name: string
  prompt: string
}
export interface TranslatorPresetStateLike {
  translatorPrompt?: string
  translatorPresets?: unknown[]
  translatorPresetId?: number
  translatorPresetTags?: { id: string; name: string }[]
}

export const defaultTranslatorPrompt =
  'You are a translator. translate the following html or text into {{slot}}. do not output anything other than the translation.'

type TranslatorPresetInput = Omit<TranslatorPreset, 'id'> & {
  folderId?: string | string[]
}

function isTranslatorPresetInput(value: unknown): value is TranslatorPresetInput {
  return (
    isRecord(value) &&
    typeof value.name === 'string' &&
    typeof value.prompt === 'string' &&
    (value.tagIds === undefined || (Array.isArray(value.tagIds) && value.tagIds.every(id => typeof id === 'string'))) &&
    (value.folderId === undefined ||
      typeof value.folderId === 'string' ||
      (Array.isArray(value.folderId) && value.folderId.every(id => typeof id === 'string')))
  )
}

function getNormalizedTranslatorPresetName(name: unknown, index: number): string {
  if (typeof name === 'string' && name.trim().length > 0) return name
  return `Preset ${index + 1}`
}

export function createTranslatorPreset(
  name = 'New Preset',
  existing: Partial<TranslatorPreset> & { folderId?: unknown } = {},
): TranslatorPreset {
  return normalizePresetTagFields({
    ...existing,
    id: typeof existing.id === 'string' && existing.id.length > 0 ? existing.id : createEntityId(),
    name,
    prompt: typeof existing.prompt === 'string' ? existing.prompt : '',
  })
}
type TranslatorPresetCollection = {
  translatorPresets: TranslatorPreset[]
  translatorPresetId: number
  translatorPrompt?: string
}

export function normalizeTranslatorPresetState<T extends TranslatorPresetStateLike>(state: T) {
  const presets = state.translatorPresets
  const translatorPresets =
    Array.isArray(presets) && presets.length
      ? presets.map((preset, index) => {
          const source = isRecord(preset) ? preset : {}
          return createTranslatorPreset(getNormalizedTranslatorPresetName(source.name, index), source)
        })
      : [createTranslatorPreset('Default', { prompt: state.translatorPrompt })]
  const translatorPresetId = normalizePresetIndex(state.translatorPresetId, translatorPresets)
  const normalized = Object.assign(state, { translatorPresets, translatorPresetId })
  syncCurrentTranslatorPresetToLegacyFields(normalized)
  return normalized
}

export function syncCurrentTranslatorPresetToLegacyFields(state: TranslatorPresetCollection) {
  state.translatorPrompt = getCurrentTranslatorPresetFromState(state).prompt
}

export function getCurrentTranslatorPresetFromState(state: TranslatorPresetCollection): TranslatorPreset {
  return state.translatorPresets[state.translatorPresetId]
}

export async function decodeTranslatorPresetFile(data: Uint8Array): Promise<TranslatorPreset> {
  const { forageStorage } = await import('../storage/client')
  const parsedPreset: unknown = await forageStorage.decodeFile('translator', data)
  if (!isTranslatorPresetInput(parsedPreset)) throw new Error('Invalid translator preset file.')
  return createTranslatorPreset(parsedPreset.name.trim().length > 0 ? parsedPreset.name : 'Imported Preset', {
    prompt: parsedPreset.prompt,
    tagIds: parsedPreset.tagIds,
    folderId: parsedPreset.folderId,
  })
}

// `maxResponse` is the translation response size; RisuAI rejects translator files without a numeric one.
export async function encodeTranslatorPresetFile(preset: TranslatorPreset, maxResponse: number): Promise<Uint8Array> {
  const { id: _id, name, ...fields } = preset
  const { forageStorage } = await import('../storage/client')
  return forageStorage.encodeFile('translator', { ...fields, name: name.trim() ? name : 'Preset', maxResponse })
}

export function getTranslatorPresetDownloadName(name: string): string {
  return sanitizeFileName(name, 'preset', '.risutl', 'translator_preset_')
}
