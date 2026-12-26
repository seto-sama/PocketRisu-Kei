import { inlayImageSettings } from '../../media/inlayImageSettings'
import { encodeBinaryMessage } from '../../network/binaryMessage'
import { replaceInvalidFileNameChars } from '../../download'
import { encodeInlayAsset, decodeInlayAsset } from '../../storage/inlayTransport'
import { getAssetUrl } from '../../storage/assetTransport'
import type { InlayInfo } from '../../storage/inlayInfo'
import { getInlayInfosBatch } from './inlayInfo'
export { getInlayInfosBatch } from './inlayInfo'
import { scanDatabaseContent } from '../../storage/scanDatabaseContent'
import { createEntityId } from 'src/ts/id'
import { getImageType } from 'src/ts/media'
import { imageForModel } from 'src/ts/media/inlayMetadata'
import { encodeCanvasImage } from 'src/ts/media/compressImage/lossyCompression'
import { getDatabase } from '../../storage/database.svelte'
import { asBuffer } from '../../util'
import { bytesToBase64 } from '../../util/bytes'
import { forageStorage } from '../../storage/client'
import { createVideoThumbnail } from './videoThumbnail'
import { type InlayAssetMeta, buildInlayMeta, getInlayMeta } from './inlayMeta'

export type InlayAsset = InlayInfo & { data: Blob }
export type InlayExplorerItem = {
  ext: string
  hasMeta: boolean
  height?: number
  id: string
  meta: InlayAssetMeta | null
  name: string
  type: InlayAsset['type'] | 'unknown'
  width?: number
}
export type CharacterChatIndexItem = { chaId: string; chats: { id: string; name: string }[]; name: string }
const INLAY_IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif']
const INLAY_AUDIO_EXTENSIONS = ['wav', 'mp3', 'ogg', 'flac']
const INLAY_VIDEO_EXTENSIONS = ['webm', 'mp4', 'mkv', 'mpeg', 'avi']
export const inlayExtensions = [...INLAY_IMAGE_EXTENSIONS, ...INLAY_AUDIO_EXTENSIONS, ...INLAY_VIDEO_EXTENSIONS]
export function getInlayAssetUrl(id: string): string {
  return getAssetUrl(`inlay/${id}`)
}

export function getInlayVideoThumbnailUrl(id: string): string {
  return getAssetUrl(`inlay_video_thumb/${id}`)
}

export function getInlayThumbnailUrl(id: string): string {
  return getAssetUrl(`inlay_thumb/${id}`)
}

export function buildInlayReference(id: string): string {
  return `{{inlayed::${id}}}`
}

export function getInlayDownloadFileName(name: string, ext: string): string {
  const safeExt = ext.trim() || 'bin'
  const trimmedName = name.trim() || 'inlay-asset.bin'
  const lastDot = trimmedName.lastIndexOf('.')
  const withExtension = trimmedName.toLowerCase().endsWith(`.${safeExt.toLowerCase()}`)
    ? trimmedName
    : `${lastDot > 0 ? trimmedName.slice(0, lastDot) : trimmedName}.${safeExt}`
  return replaceInvalidFileNameChars(withExtension)
}

const INLAY_PREFIX = 'inlay/'
type LRUEntry = { asset: InlayAsset; lastAccessed: number; size: number }
const inlayLRUCache = new Map<string, LRUEntry>()
let totalLRUSize = 0
const MB = 1024 * 1024

function getNavigatorDeviceMemory(): number | undefined {
  if (typeof navigator === 'undefined') return undefined
  const value = (navigator as Navigator & { deviceMemory?: number }).deviceMemory
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return undefined
  return value
}

function getInlayCacheLimit(deviceMemory = getNavigatorDeviceMemory()): number {
  if (deviceMemory === undefined) return 192 * MB
  if (deviceMemory <= 2) return 48 * MB
  if (deviceMemory <= 4) return 96 * MB
  if (deviceMemory <= 8) return 192 * MB
  return 256 * MB
}

const INLAY_CACHE_LIMIT = getInlayCacheLimit()

function lruGet(id: string): InlayAsset | null {
  const entry = inlayLRUCache.get(id)
  if (!entry) return null
  entry.lastAccessed = Date.now()
  return entry.asset
}

function lruSet(id: string, asset: InlayAsset): void {
  const size = asset.data.size
  const existing = inlayLRUCache.get(id)
  if (existing) totalLRUSize -= existing.size
  inlayLRUCache.set(id, { asset, lastAccessed: Date.now(), size })
  totalLRUSize += size
  if (totalLRUSize > INLAY_CACHE_LIMIT) {
    const sorted = [...inlayLRUCache.entries()].sort((a, b) => a[1].lastAccessed - b[1].lastAccessed)
    for (const [key, entry] of sorted) {
      if (totalLRUSize <= INLAY_CACHE_LIMIT) break
      inlayLRUCache.delete(key)
      totalLRUSize -= entry.size
    }
  }
}

function lruDelete(id: string): void {
  const entry = inlayLRUCache.get(id)
  if (entry) {
    totalLRUSize -= entry.size
    inlayLRUCache.delete(id)
  }
}

function toCoreInlayAsset(asset: InlayAsset): InlayAsset {
  return {
    data: asset.data,
    ext: asset.ext,
    height: asset.height,
    name: asset.name,
    type: asset.type,
    width: asset.width,
  }
}

export { getInlayMeta } from './inlayMeta'

function blobToBase64(blob: Blob): Promise<string> {
  const reader = new FileReader()
  reader.readAsDataURL(blob)
  return new Promise<string>((resolve, reject) => {
    reader.onloadend = () => {
      resolve(reader.result as string)
    }
    reader.onerror = reject
  })
}

function buildExplorerItem(id: string, info?: InlayInfo): InlayExplorerItem {
  const meta = info?.meta ?? null
  return {
    ext: info?.ext ?? '',
    hasMeta: meta !== null,
    height: info?.height,
    id,
    meta,
    name: info?.name ?? id,
    type: info?.type ?? 'image',
    width: info?.width,
  }
}

function displayName(name: unknown, id: string, fallback: string) {
  if (typeof name === 'string' && name.trim()) return name
  return id.trim() ? id : fallback
}

export async function postInlayAsset(img: { name: string; data: Uint8Array }) {
  const ext = img.name.split('.').at(-1).toLowerCase()
  if (INLAY_IMAGE_EXTENSIONS.includes(ext)) {
    return writeInlayImage(img.data, { name: img.name })
  }
  const type = INLAY_AUDIO_EXTENSIONS.includes(ext) ? 'audio' : INLAY_VIDEO_EXTENSIONS.includes(ext) ? 'video' : null
  if (!type) return null
  const data = new Blob([asBuffer(img.data)], { type: `${type}/${ext}` })
  const id = createEntityId()
  const thumbnailPromise = type === 'video' ? createVideoThumbnail(data).catch(() => null) : null
  await setInlayAsset(id, { name: img.name, data, ext, type })
  const thumbnail = await thumbnailPromise
  if (thumbnail) {
    // A preview failure must not undo the original upload.
    await forageStorage.saveInlayVideoThumbnail(id, thumbnail).catch(() => {})
  }
  return id
}

export async function writeInlayImage(source: Uint8Array, arg: { name?: string; id?: string } = {}) {
  const id = arg.id ?? createEntityId()
  const settings = inlayImageSettings(getDatabase())
  const meta = buildInlayMeta(arg.id ? await getInlayMeta(id) : null)
  await forageStorage.setItem(INLAY_PREFIX + id, encodeBinaryMessage({ name: arg.name ?? id, meta, settings }, source))
  // Only the server has the encoded bytes.
  lruDelete(id)
  _explorerItemsCache = null
  return id
}

export async function getInlayAsset(id: string, forModel = false) {
  const img = await getInlayAssetBlob(id)
  if (!img) return null
  if (forModel && img.type === 'image') {
    const bytes = imageForModel(new Uint8Array(await img.data.arrayBuffer()))
    return { ...img, data: `data:${img.data.type};base64,${bytesToBase64(bytes)}` }
  }
  return { ...img, data: await blobToBase64(img.data) }
}

export async function getInlayAssetBlob(id: string): Promise<InlayAsset | null> {
  const cached = lruGet(id)
  if (cached) return { ...cached }
  try {
    const buf = await forageStorage.getItem(INLAY_PREFIX + id)
    if (!buf?.length) return null
    const {
      metadata: { mime, ...metadata },
      bytes,
    } = decodeInlayAsset(buf)
    const asset = toCoreInlayAsset({ ...metadata, data: new Blob([asBuffer(bytes)], { type: mime }) })
    lruSet(id, asset)
    return { ...asset }
  } catch {
    return null
  }
}

export async function listInlayKeys(): Promise<string[]> {
  const keys = await forageStorage.keys(INLAY_PREFIX)
  return keys.map(key => key.slice(INLAY_PREFIX.length))
}

export function getCharacterChatIndex(): CharacterChatIndexItem[] {
  return getDatabase().characters.map(({ chaId, name, chats }, index) => ({
    chaId,
    name: displayName(name, chaId, `Character ${index + 1}`),
    chats: chats.map(({ id, name }, chatIndex) => ({
      id,
      name: displayName(name, id, `Chat ${chatIndex + 1}`),
    })),
  }))
}

// Cache metadata to avoid repeating the gallery's batch reads on re-entry.
let _explorerItemsCache: InlayExplorerItem[] | null = null
let _explorerItemsCacheTime = 0
const EXPLORER_CACHE_TTL = 30_000

export async function listInlayExplorerItems(forceRefresh = false): Promise<InlayExplorerItem[]> {
  if (!forceRefresh && _explorerItemsCache && Date.now() - _explorerItemsCacheTime < EXPLORER_CACHE_TTL) {
    return _explorerItemsCache
  }
  const ids = await listInlayKeys()
  if (ids.length === 0) {
    _explorerItemsCache = []
    _explorerItemsCacheTime = Date.now()
    return []
  }
  const itemMap = await getInlayExplorerItemsBatch(ids)
  const items = ids.map(id => itemMap[id])
  _explorerItemsCache = items
  _explorerItemsCacheTime = Date.now()
  return items
}

export async function getInlayExplorerItemsBatch(ids: string[]): Promise<Record<string, InlayExplorerItem>> {
  const infos = await getInlayInfosBatch(ids)
  return Object.fromEntries(ids.map(id => [id, buildExplorerItem(id, infos[id])]))
}

export async function setInlayAsset(id: string, img: InlayAsset) {
  const existingMeta = await getInlayMeta(id)
  const nextMeta = buildInlayMeta(img.meta ?? existingMeta)
  const asset = toCoreInlayAsset(img)
  const { data, ...metadata } = asset
  const bytes = encodeInlayAsset(
    { ...metadata, meta: nextMeta, mime: data.type },
    new Uint8Array(await data.arrayBuffer()),
  )
  await forageStorage.setItem(INLAY_PREFIX + id, bytes)
  lruSet(id, asset)
  _explorerItemsCache = null
}

export async function removeInlayAsset(id: string) {
  try {
    await forageStorage.removeItem(INLAY_PREFIX + id)
    lruDelete(id)
  } catch {}
  _explorerItemsCache = null
}
export type InlayScanResult = { scannedAt: number; totalMessages: number; refCounts: Record<string, number> }

export async function scanInlayReferences(candidates: string[]): Promise<InlayScanResult> {
  return await scanDatabaseContent('inlay', candidates)
}

export async function reencodeImage(img: Uint8Array) {
  return getImageType(img) === 'PNG' ? img : encodeCanvasImage(img, 'image/png')
}
