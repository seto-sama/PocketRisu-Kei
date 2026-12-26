import { codes, createApiError } from './utils/apiErrors.js'
import { encode as encodeMessagePack } from './utils/messagePack.js'

const MAX_ENTRY_NAME_BYTES = 1024
export const PLUGIN_STORAGE_BACKUP_PREFIX = 'plugin-storage/'
// Older and upstream backups omit this marker so restore preserves local plugin state.
export const PLUGIN_STORAGE_BACKUP_MANIFEST = `${PLUGIN_STORAGE_BACKUP_PREFIX}_manifest`
export const PLUGIN_STORAGE_BACKUP_NAMESPACES = Object.freeze(['localStorage', 'localForage'])

export function entryNameLength(buffer, offset = 0) {
  const length = buffer.readUInt32LE(offset)
  if (!length || length > MAX_ENTRY_NAME_BYTES) throw new Error(`Invalid backup entry name length: ${length}`)
  return length
}

export async function readBackupEntries(source, { maxBytes = 0, totalBytes = 0, onProgress }, onEntry) {
  let bytesReceived = 0
  const parts = []
  let buffered = 0
  let needed = 4
  for await (const chunk of source) {
    bytesReceived += chunk.length
    if (maxBytes > 0 && bytesReceived > maxBytes) throw createApiError(codes.BACKUP_TOO_LARGE, 413, { maxBytes })
    onProgress?.(bytesReceived, totalBytes)
    parts.push(Buffer.from(chunk))
    buffered += chunk.length
    if (buffered < needed) continue
    const buffer = parts.length === 1 ? parts[0] : Buffer.concat(parts, buffered)
    parts.length = 0
    let offset = 0
    while (buffered >= 4) {
      const nameLength = entryNameLength(buffer, offset)
      needed = 8 + nameLength
      if (buffered < needed) break
      const dataStart = offset + needed
      needed += buffer.readUInt32LE(dataStart - 4)
      if (buffered < needed) break
      const name = buffer.toString('utf8', offset + 4, dataStart - 4)
      // Malformed UTF-8 can expand when decoded and re-encoded.
      if (Buffer.byteLength(name) > MAX_ENTRY_NAME_BYTES) {
        throw new Error(`Backup entry name too long: ${name.slice(0, 64)}`)
      }
      onEntry(name, buffer.subarray(dataStart, offset + needed))
      offset += needed
      buffered -= needed
      needed = 4
    }
    if (buffered) parts.push(buffer.subarray(offset))
  }
  if (buffered) throw new Error('Backup stream ended with incomplete entry')
  return bytesReceived
}

export function encodeBackupEntryHeader(name, size) {
  const encodedName = Buffer.from(name, 'utf-8')
  const header = Buffer.allocUnsafe(8 + encodedName.length)
  header.writeUInt32LE(encodedName.length, 0)
  encodedName.copy(header, 4)
  header.writeUInt32LE(size, 4 + encodedName.length)
  return header
}

export function createPluginStorageBackupEntries(rows) {
  const entry = (backupName, buffer) => ({
    kind: 'buffer',
    backupName,
    sortKey: backupName,
    buffer,
    size: buffer.length,
  })
  const manifest = JSON.stringify({ version: 1, namespaces: PLUGIN_STORAGE_BACKUP_NAMESPACES })
  const entries = [entry(PLUGIN_STORAGE_BACKUP_MANIFEST, Buffer.from(manifest))]
  for (const { namespace, key, value, owner } of rows) {
    const backupName = `${PLUGIN_STORAGE_BACKUP_PREFIX}${namespace}/${Buffer.from(key).toString('base64url')}`
    if (Buffer.byteLength(backupName) > MAX_ENTRY_NAME_BYTES) {
      throw new Error(`Plugin storage backup entry name too long: ${namespace}`)
    }
    const buffer = encodeMessagePack({ value, ...(typeof owner === 'string' ? { owner } : {}) })
    entries.push(entry(backupName, buffer))
  }
  return entries
}
