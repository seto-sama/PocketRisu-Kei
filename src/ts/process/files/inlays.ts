import { Buffer } from 'buffer'
import { encodeInlayAsset, decodeInlayAsset, type InlayMetadata } from '../../storage/inlayTransport'
import { getAssetUrl } from '../../storage/assetTransport'
import { normalizeInlayMeta, type InlayInfo } from '../../storage/inlayInfo'
import { getInlayInfosBatch } from './inlayInfo'
export { getInlayInfosBatch } from './inlayInfo'
import { scanDatabaseContent } from '../../storage/scanDatabaseContent'
import { createEntityId } from 'src/ts/id'
import { getImageType } from 'src/ts/media'
import { getDatabase } from '../../storage/database.svelte'
import { getGenerationModelMetadata } from '../models/modelString'
import { asBuffer } from '../../util'
import { forageStorage } from '../../storage/client'
import { createVideoThumbnail } from './videoThumbnail'
import { type InlayAssetMeta, buildInlayMeta, getInlayMeta } from './inlayMeta'

export type InlayAsset = {
  ext: string
  height?: number
  name: string
  width?: number
  type: InlayMetadata['type']
  data: Blob
  meta?: InlayAssetMeta
}
export type InlayExplorerInfo = InlayInfo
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
export const INLAY_IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif'] as const
export const INLAY_AUDIO_EXTENSIONS = ['wav', 'mp3', 'ogg', 'flac'] as const
export const INLAY_VIDEO_EXTENSIONS = ['webm', 'mp4', 'mkv'] as const
export const INLAY_IMAGE_SIZE_PIXELS = {
  '1k': 1024 * 1024,
  '2k': 2048 * 2048,
  '4k': 4096 * 4096,
  original: Number.POSITIVE_INFINITY,
} as const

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
  return withExtension.replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_')
}

export function fitInlayImageSize(width: number, height: number, maxPixels: number): { width: number; height: number } {
  const currentPixels = width * height
  if (currentPixels <= maxPixels) return { width, height }
  const scaleFactor = Math.sqrt(maxPixels / currentPixels)
  return {
    width: Math.max(1, Math.floor(width * scaleFactor)),
    height: Math.max(1, Math.floor(height * scaleFactor)),
  }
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

function buildExplorerItem(id: string, info: InlayExplorerInfo | null, meta: InlayAssetMeta | null): InlayExplorerItem {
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

function getSafeChatName(name: unknown, fallbackId: string, index: number): string {
  if (typeof name === 'string' && name.trim().length > 0) return name
  if (fallbackId.trim().length > 0) return fallbackId
  return `Chat ${index + 1}`
}

function getSafeCharacterName(name: unknown, fallbackId: string, index: number): string {
  if (typeof name === 'string' && name.trim().length > 0) return name
  if (fallbackId.trim().length > 0) return fallbackId
  return `Character ${index + 1}`
}

export async function postInlayAsset(img: { name: string; data: Uint8Array }) {
  const ext = img.name.split('.').at(-1)
  if (INLAY_IMAGE_EXTENSIONS.includes(ext as (typeof INLAY_IMAGE_EXTENSIONS)[number])) {
    return await writeInlayImage(new Blob([asBuffer(img.data)], { type: `image/${ext}` }), { name: img.name })
  }
  const type = INLAY_AUDIO_EXTENSIONS.includes(ext as (typeof INLAY_AUDIO_EXTENSIONS)[number])
    ? 'audio'
    : INLAY_VIDEO_EXTENSIONS.includes(ext as (typeof INLAY_VIDEO_EXTENSIONS)[number])
      ? 'video'
      : null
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

/** Accepts image bytes or a data URI; rejects when the browser cannot decode, draw or encode it. */
export async function writeInlayImage(source: Blob | string, arg: { name?: string; id?: string } = {}) {
  const db = getDatabase()
  const compressionEnabled = db.inlayImageCompression
  const size = compressionEnabled ? (db.inlayImageSize ?? '1k') : 'original'
  const canvas = document.createElement('canvas')
  const url = typeof source === 'string' ? source : URL.createObjectURL(source)
  try {
    const image = new Image()
    image.src = url
    await image.decode().catch(() => {
      throw new Error('Failed to decode inlay image')
    })
    const fitted = fitInlayImageSize(image.naturalWidth, image.naturalHeight, INLAY_IMAGE_SIZE_PIXELS[size])
    canvas.width = fitted.width
    canvas.height = fitted.height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas 2D context is unavailable')
    ctx.drawImage(image, 0, 0, fitted.width, fitted.height)
  } finally {
    if (typeof source !== 'string') URL.revokeObjectURL(url)
  }
  const ext = compressionEnabled ? (db.inlayImageFormat ?? 'webp') : 'png'
  const pngBlob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png', 1))
  if (!pngBlob) throw new Error('Failed to encode inlay image')
  const imageBlob =
    compressionEnabled && ext === 'webp'
      ? await forageStorage.encodeInlayWebp(new Uint8Array(await pngBlob.arrayBuffer()), {
          lossy: db.inlayImageLossy ?? true,
          quality: db.inlayImageQuality ?? 0.85,
        })
      : pngBlob
  const imgid = arg.id ?? createEntityId()
  await setInlayAsset(imgid, {
    name: arg.name ?? imgid,
    data: imageBlob,
    ext,
    height: canvas.height,
    width: canvas.width,
    type: 'image',
  })
  return `${imgid}`
}

export async function getInlayAsset(id: string) {
  const img = await getInlayAssetBlob(id)
  return img && { ...img, data: await blobToBase64(img.data) }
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
  const db = getDatabase()
  const characters = Array.isArray(db?.characters) ? db.characters : []
  const result: CharacterChatIndexItem[] = []
  for (let i = 0; i < characters.length; i++) {
    const char = characters[i]
    const chaId = typeof char?.chaId === 'string' ? char.chaId : ''
    if (!chaId) continue
    const chats = Array.isArray(char?.chats) ? char.chats : []
    result.push({
      chaId,
      chats: chats
        .map((chat, chatIndex) => {
          const id = typeof chat?.id === 'string' ? chat.id : ''
          if (!id) return null
          return {
            id,
            name: getSafeChatName(chat?.name, id, chatIndex),
          }
        })
        .filter((chat): chat is CharacterChatIndexItem['chats'][number] => chat !== null),
      name: getSafeCharacterName(char?.name, chaId, i),
    })
  }
  return result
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
  if (!Array.isArray(ids) || ids.length === 0) return {}
  const infos = await getInlayInfosBatch(ids)
  return Object.fromEntries(
    ids.map(id => [id, buildExplorerItem(id, infos[id] ?? null, normalizeInlayMeta(infos[id]?.meta) ?? null)]),
  )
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

export function supportsInlayImage() {
  return getGenerationModelMetadata('model').vision
}

export async function reencodeImage(img: Uint8Array) {
  if (getImageType(img) === 'PNG') return img
  const canvas = document.createElement('canvas')
  const imgObj = new Image()
  imgObj.src = URL.createObjectURL(new Blob([asBuffer(img)], { type: `image/png` }))
  await imgObj.decode()
  const drawHeight = imgObj.height
  const drawWidth = imgObj.width
  canvas.width = drawWidth
  canvas.height = drawHeight
  const ctx = canvas.getContext('2d')
  ctx.drawImage(imgObj, 0, 0, drawWidth, drawHeight)
  const b64 = canvas.toDataURL('image/png').split(',')[1]
  const b = Buffer.from(b64, 'base64')
  return b
}
