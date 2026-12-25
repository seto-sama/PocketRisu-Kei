import { readCardAssets } from '../storage/cardAssets'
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
import { AppendableBuffer, saveAsset } from '../globalApi.svelte'
import { sleep } from '../util'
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

export async function decodeModule(buf: Uint8Array): Promise<{ module: RisuModule; end: number } | null> {
  if (buf[0] !== 111 || buf[1] !== 0) return null
  const end = 6 + new DataView(buf.buffer, buf.byteOffset, buf.byteLength).getUint32(2, true)
  const { type, module } = JSON.parse(bytesToUtf8(await decodeRPack(buf.subarray(6, end))))
  return type === 'risuModule' ? { module, end } : null
}

// prepare runs before any asset is saved, so a declined import leaves no orphan assets.
export async function readModule(
  buf: Uint8Array,
  prepare: (module: RisuModule) => Promise<RisuModule | null> = async module => module,
): Promise<RisuModule | null> {
  const decoded = await decodeModule(buf)
  if (!decoded) {
    alertError(language.errors.noData)
    return null
  }
  let pos = decoded.end
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const readLength = () => {
    const len = view.getUint32(pos, true)
    pos += 4
    return len
  }
  const readByte = () => view.getUint8(pos++)
  const readData = (len: number) => {
    const data = buf.subarray(pos, pos + len)
    pos += len
    return data
  }
  const module = await prepare(decoded.module)
  if (!module) return null
  const maxConcurrentAssetSaves = 10
  const retryDelayMs = 5000
  const maxRetries = 3
  const totalAssets = module.assets?.length ?? 0
  let completed = 0

  type AssetTask = { index: number; data: Uint8Array }
  const runAssetTasks = async (tasks: AssetTask[]) => {
    const inFlight = new Set<Promise<void>>()
    const failed: AssetTask[] = []
    const runTask = (task: AssetTask) => {
      const promise = (async () => {
        try {
          const decoded = await decodeRPack(task.data)
          if (!module.assets?.[task.index]) throw new Error(`Missing asset metadata for index ${task.index}`)
          module.assets[task.index][1] = await saveAsset(decoded)
          completed += 1
        } catch {
          failed.push(task)
        } finally {
          alertWait(`Loading... (Adding Assets ${completed} / ${totalAssets})`)
        }
      })()
      inFlight.add(promise)
      promise.finally(() => inFlight.delete(promise))
    }
    for (const task of tasks) {
      while (inFlight.size >= maxConcurrentAssetSaves) {
        await Promise.race(inFlight)
      }
      runTask(task)
    }
    await Promise.all(inFlight)
    return failed
  }
  const tasks: AssetTask[] = []
  for (let mark = readByte(); mark !== 0; mark = readByte()) {
    if (mark !== 1) {
      alertError(language.errors.noData)
      return null
    }
    tasks.push({ index: tasks.length, data: readData(readLength()) })
  }
  try {
    let failed = await runAssetTasks(tasks)
    for (let retry = 0; failed.length > 0 && retry < maxRetries; retry++) {
      await sleep(retryDelayMs)
      failed = await runAssetTasks(failed)
    }
    if (failed.length > 0) throw new Error(`Failed to save ${failed.length} assets`)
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
