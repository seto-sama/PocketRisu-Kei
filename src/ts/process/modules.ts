import { CardAssetBatch, readCardAssets } from '../storage/cardAssets'
import { maxCardAssetBytes } from '../storage/charx'
import { language } from 'src/lang'
import { bytesToUtf8, utf8ToBytes } from '../util/bytes'
import { alertClear, alertConfirm, alertError, alertWait } from '../alert.svelte'
import {
  getCurrentCharacter,
  getCurrentChat,
  type character,
  type Chat,
  type customscript,
  type loreBook,
  type triggerscript,
} from '../storage/database.svelte'
import { getChatDatabase } from '../storage/chatPromptState.svelte'
import { saveAsset } from '../globalApi.svelte'
import { AppendableBuffer } from '../util/byteWriters'
import { createEntityId } from '../id'
import { compressImage } from '../media'
import { decodeRPack, encodeRPack } from '../rpack/rpack_js'
import { uiState } from '../stores.svelte'
import { importedTagFields, normalizePresetTagFields, type PresetTagFields } from '../preset/tags'
import { exportPresetFile, showExportAssetProgress } from '../preset/export'
import { getEnabledModules } from './moduleSelection'
import { removeTriggerCode } from '../../../shared/triggerCode.mjs'
import { logRemovedTriggerCode } from '../triggerCodeLog'
import { updateLorebooks } from './lorebookUpgrade'
import { pickFields } from '../util/pickFields'
import { migrateStoredTriggers } from './triggerDeprecatedV2Migration'

export interface MCPModule {
  url: string
}
export interface RisuModule extends PresetTagFields {
  name: string
  description: string
  lorebook?: loreBook[]
  imageTagBundleLorebookId?: string
  regex?: customscript[]
  cjs?: string
  trigger?: triggerscript[]
  id: string
  lowLevelAccess?: boolean
  hideIcon?: boolean
  backgroundEmbedding?: string
  assets?: [string, string, string][]
  namespace?: string
  customModuleToggle?: string
  mcp?: MCPModule
  icon?: string
}

export async function encodeModuleLegacy(
  module: RisuModule,
  onProgress?: (completed: number, total: number) => void,
): Promise<Uint8Array> {
  const apb = new AppendableBuffer()
  const writeLength = (len: number) => {
    const lenbuf = new Uint8Array(4)
    new DataView(lenbuf.buffer).setUint32(0, len, true)
    apb.append(lenbuf)
  }
  const writeByte = (byte: number) => apb.append(Uint8Array.of(byte))
  const assets = structuredClone(module.assets ?? [])
  const content = { ...module, assets: assets.map(([name, , ext]) => [name, '', ext]) }
  const mainbuf = await encodeRPack(utf8ToBytes(JSON.stringify({ module: content, type: 'risuModule' }, null, 2)))
  writeByte(111)
  writeByte(0)
  writeLength(mainbuf.length)
  apb.append(mainbuf)
  if (assets.length > 0) onProgress?.(0, assets.length)
  let completed = 0
  const names = new Map(assets.map(([name, key]) => [key, name]))
  for await (const rData of readCardAssets(
    assets.map(asset => asset[1]),
    names,
  )) {
    writeByte(1)
    const encoded = await encodeRPack(await compressImage(rData))
    writeLength(encoded.length)
    apb.append(encoded)
    onProgress?.(++completed, assets.length)
  }
  writeByte(0)
  return apb.buffer
}

export async function exportModuleLegacy(module: RisuModule) {
  await exportPresetFile(`${module.name}.risum`, await encodeModuleLegacy(module, showExportAssetProgress))
}

type ModuleSource = Uint8Array | Blob

async function readRange(source: ModuleSource, start: number, end: number) {
  return source instanceof Uint8Array
    ? source.subarray(start, end)
    : new Uint8Array(await source.slice(start, end).arrayBuffer())
}

function readLength(header: Uint8Array) {
  return new DataView(header.buffer, header.byteOffset, header.byteLength).getUint32(header.length - 4, true)
}

export async function decodeModule(source: ModuleSource): Promise<{ module: RisuModule; end: number } | null> {
  const header = await readRange(source, 0, 6)
  if (header.length !== 6 || header[0] !== 111 || header[1] !== 0) return null
  const end = 6 + readLength(header)
  const { type, module } = JSON.parse(bytesToUtf8(await decodeRPack(await readRange(source, 6, end))))
  return type === 'risuModule' ? { module, end } : null
}

// prepare runs before any asset is saved, so a declined import leaves no orphan assets.
export async function readModule(
  source: ModuleSource,
  prepare: (module: RisuModule) => Promise<RisuModule | null> = async module => module,
): Promise<RisuModule | null> {
  const decoded = await decodeModule(source)
  if (!decoded) {
    alertError(language.errors.noData)
    return null
  }
  const module = await prepare(decoded.module)
  if (!module) return null
  const assets = module.assets ?? []
  // Walk every header first so a truncated file saves no assets.
  const ranges: [start: number, end: number][] = []
  for (let pos = decoded.end; ;) {
    const header = await readRange(source, pos, pos + 5)
    if (header[0] === 0) break
    if (header[0] !== 1 || header.length !== 5 || !assets[ranges.length]) {
      alertError(language.errors.noData)
      return null
    }
    const start = pos + 5
    pos = start + readLength(header)
    ranges.push([start, pos])
  }
  const batch = new CardAssetBatch()
  try {
    for (const [i, [start, end]] of ranges.entries()) {
      alertWait(`Loading... (Adding Assets ${i + 1} / ${assets.length})`)
      const data = await decodeRPack(await readRange(source, start, end))
      assets[i][1] = data.length > maxCardAssetBytes ? await saveAsset(data) : await batch.add(data)
    }
    await batch.flush()
  } finally {
    alertClear()
  }
  return module
}

// MCP servers can run local commands and must be configured through settings.
const importedModuleFields = {
  name: true,
  description: true,
  lorebook: true,
  imageTagBundleLorebookId: true,
  regex: true,
  cjs: false,
  trigger: true,
  id: true,
  lowLevelAccess: true,
  hideIcon: true,
  backgroundEmbedding: true,
  assets: true,
  namespace: true,
  customModuleToggle: true,
  mcp: false,
  icon: true,
  tagIds: true,
} satisfies Record<keyof RisuModule, boolean>

export async function prepareImportedModule(source: RisuModule): Promise<RisuModule | null> {
  const module = pickFields<RisuModule>(source, [
    ...Object.keys(importedModuleFields).filter(field => importedModuleFields[field as keyof RisuModule]),
    ...importedTagFields,
  ]) as RisuModule
  if (module.lowLevelAccess && !(await alertConfirm(language.lowLevelAccessConfirm))) return null
  module.id = createEntityId()
  const { triggers, removed } = removeTriggerCode(module.trigger, `module "${module.name}"`)
  module.trigger = migrateStoredTriggers(triggers)
  logRemovedTriggerCode(removed)
  if (Array.isArray(module.lorebook)) module.lorebook = updateLorebooks(module.lorebook)
  return normalizePresetTagFields(module)
}

export function getModules(character = getCurrentCharacter(), chat = getCurrentChat()) {
  return getEnabledModules(getChatDatabase(chat), character, chat)
}

export function getModuleLorebooks(character?: character, chat?: Chat) {
  return getModules(character, chat).flatMap(module => module.lorebook ?? [])
}

export function getModuleAssets(character?: character, chat?: Chat) {
  return getModules(character, chat).flatMap(module => module.assets ?? [])
}

// Runtime attribution must not leak into exported module data.
export function getModuleTriggers(character?: character, chat?: Chat): triggerscript[] {
  return getModules(character, chat).flatMap(({ id: moduleId, lowLevelAccess, trigger }) =>
    (trigger ?? []).map(item => ({ ...item, lowLevelAccess, moduleId })),
  )
}

export function getModuleRegexScripts(character?: character, chat?: Chat) {
  return getModules(character, chat).flatMap(module => module.regex ?? [])
}

export function getModuleMcps(character?: character, chat?: Chat) {
  return [...new Set(getModules(character, chat).flatMap(module => module.mcp?.url || []))]
}

export function moduleUpdate() {
  const modules = getModules()
  uiState.moduleBackgroundEmbedding = modules
    .map(({ backgroundEmbedding }) => (backgroundEmbedding ? `\n${backgroundEmbedding}\n` : ''))
    .join('')
  uiState.hideIcon = getCurrentCharacter()?.hideChatIcon || modules.some(module => module.hideIcon)
}
