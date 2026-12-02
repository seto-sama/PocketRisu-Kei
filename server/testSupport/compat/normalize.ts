import { Unpackr } from 'msgpackr'
import { createHash } from 'node:crypto'
import { inflateRawSync, unzipSync } from 'node:zlib'
import { decodeBackup } from './decode.js'

const MAGIC_RAW = Buffer.from([0, 82, 73, 83, 85, 83, 65, 86, 69, 0, 7])
const MAGIC_COMPRESSED = Buffer.from([0, 82, 73, 83, 85, 83, 65, 86, 69, 0, 8])

const unpackr = new Unpackr({ int64AsType: 'number', useRecords: false })

export function decodeRisuDat(buf: Buffer): Record<string, unknown> {
  if (buf.subarray(0, MAGIC_RAW.length).equals(MAGIC_RAW)) {
    return unpackr.decode(buf.subarray(MAGIC_RAW.length))
  }
  if (buf.subarray(0, MAGIC_COMPRESSED.length).equals(MAGIC_COMPRESSED)) {
    const compressed = buf.subarray(MAGIC_COMPRESSED.length)
    let decompressed: Buffer
    try {
      decompressed = unzipSync(compressed)
    } catch {
      decompressed = inflateRawSync(compressed)
    }
    return unpackr.decode(decompressed)
  }
  return unpackr.decode(buf)
}

export interface NormalizedDb {
  characterCount: number
  characters: Array<{
    name: string
    chaId: string
    chatCount: number
    messageCounts: number[]
    firstMessages: string[]
    lastMessages: string[]
  }>
  personaCount: number
  settingKeys: string[]
}

export function normalizeDatabase(db: Record<string, unknown>): NormalizedDb {
  const chars = Array.isArray(db.characters) ? db.characters : []

  const characters = chars
    .filter((c: any) => c && typeof c === 'object')
    .map((c: any) => ({
      name: String(c.name ?? ''),
      chaId: String(c.chaId ?? ''),
      chatCount: Array.isArray(c.chats) ? c.chats.length : 0,
      messageCounts: Array.isArray(c.chats)
        ? c.chats.map((chat: any) =>
            Array.isArray(chat?.message) ? chat.message.length : 0,
          )
        : [],
      firstMessages: Array.isArray(c.chats)
        ? c.chats.map((chat: any) => {
            const msgs = Array.isArray(chat?.message) ? chat.message : []
            return msgs.length > 0 ? String(msgs[0]?.data ?? '') : ''
          })
        : [],
      lastMessages: Array.isArray(c.chats)
        ? c.chats.map((chat: any) => {
            const msgs = Array.isArray(chat?.message) ? chat.message : []
            return msgs.length > 0 ? String(msgs[msgs.length - 1]?.data ?? '') : ''
          })
        : [],
    }))
    .sort((a, b) => a.chaId.localeCompare(b.chaId))

  const personas = Array.isArray((db as any).personas) ? (db as any).personas : []

  const settingKeys = Object.keys(db)
    .filter(k => k !== 'characters')
    .sort()

  return {
    characterCount: characters.length,
    characters,
    personaCount: personas.length,
    settingKeys,
  }
}

export function normalizeBackup(bin: Buffer): { raw: Record<string, unknown>; normalized: NormalizedDb } {
  const entries = decodeBackup(bin)
  const dbEntry = entries.find(e => e.name === 'database.risudat')
  if (!dbEntry) throw new Error('Backup does not contain database.risudat')
  const raw = decodeRisuDat(dbEntry.data)
  return { raw, normalized: normalizeDatabase(raw) }
}

export interface AssetFingerprint {
  name: string
  hash: string
}

export function fingerprintAssets(bin: Buffer): AssetFingerprint[] {
  return decodeBackup(bin)
    .filter(e => e.name !== 'database.risudat' && !e.name.startsWith('plugin-storage/'))
    .map(e => ({
      name: e.name,
      hash: createHash('sha256').update(e.data).digest('hex'),
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
}
