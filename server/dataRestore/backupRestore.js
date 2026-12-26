import { openDatabase, withTransaction } from '../sqlite.js'
import { isInlayMediaType } from '../../shared/inlayTypes.mjs'
import { normalizeInlayInfo, normalizeInlayMeta } from '../../src/ts/storage/inlayInfo.ts'
import { hash } from 'node:crypto'
import fsSync from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { decode as decodeMessagePack } from 'msgpackr'
import { decryptAccountBackup } from './accountBackup.js'
import { INLAY_SWAP_KEY, previousInlayDir, rollBackInlaySwap } from './inlaySwap.js'
import { isInvalidPathSegment } from './pathSegment.js'
import {
  entryNameLength,
  readBackupEntries,
  PLUGIN_STORAGE_BACKUP_PREFIX,
  PLUGIN_STORAGE_BACKUP_MANIFEST,
  PLUGIN_STORAGE_BACKUP_NAMESPACES,
} from '../backupFormat.js'

function createBackupRestoreService({
  savePath,
  inlayDir,
  sqliteDb,
  kvGet,
  kvSet,
  kvDel,
  kvDelPrefix,
  checkpointWal,
  createBackupAndRotate,
  syncTrashRetention,
  prepareDatabaseProjection,
  replacePluginStorage,
  normalizeInlayExt,
  isSafeInlayId,
  ensureInlayDir,
  isInlayCompressionRunning,
  normalizeColdStorageStorageKey,
  normalizeColdStorageBackupBuffer,
  logger,
}) {
  async function importBackupFromSource(dataSource, options = {}) {
    let databaseRaw = null
    let encryptionMarker = null
    let assetsRestored = 0
    let hasPluginStorageSnapshot = false
    let hasPluginStorageEntries = false
    const seenNonAssets = new Set()
    const stagedInlayPaths = new Map()
    const sidecarMap = new Map()
    const legacyInlayMetadata = new Map()
    const stagingDir = path.join(savePath, 'inlays_import_staging')
    const backupInlayDir = previousInlayDir(savePath)
    const stagingDatabasePath = path.join(savePath, 'backup_restore_stage.sqlite')
    const inlaySwap = { savePath, inlayDir, kvGet, kvDel }
    rollBackInlaySwap(inlaySwap)
    await fs.rm(stagingDir, { recursive: true, force: true })
    await fs.rm(backupInlayDir, { recursive: true, force: true })
    await fs.rm(stagingDatabasePath, { force: true })
    await fs.mkdir(stagingDir, { recursive: true })
    let stagingDb = null

    function stagingInlayFilePath(id, ext) {
      const filePath = path.resolve(stagingDir, `${id}.${normalizeInlayExt(ext)}`)
      if (path.dirname(filePath) !== path.resolve(stagingDir)) {
        throw new Error(`Path escapes inlay staging directory: ${filePath}`)
      }
      return filePath
    }
    const stagingSidecarPath = id => stagingInlayFilePath(id, 'meta.json')
    function writeStagingInlayFileSync(id, ext, buffer) {
      const filePath = stagingInlayFilePath(id, ext)
      fsSync.writeFileSync(filePath, buffer)
      stagedInlayPaths.set(id, filePath)
    }
    try {
      stagingDb = openDatabase(stagingDatabasePath)
      // The staging file is disposable; skipping its journal avoids doubling a multi-GB backup.
      stagingDb.exec('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF')
      stagingDb.exec(`
                CREATE TABLE entries (
                    key TEXT PRIMARY KEY,
                    value BLOB NOT NULL
                )
            `)
      stagingDb.exec(`
                CREATE TABLE plugin_storage_entries (
                    namespace TEXT NOT NULL,
                    storage_key TEXT NOT NULL,
                    payload BLOB NOT NULL,
                    owner TEXT,
                    PRIMARY KEY (namespace, storage_key)
                )
            `)
      const stageColdStorage = stagingDb.prepare('INSERT INTO entries(key, value) VALUES (?, ?)')
      const stageAsset = stagingDb.prepare('INSERT OR REPLACE INTO entries(key, value) VALUES (?, ?)')
      const getStagedKv = stagingDb.prepare('SELECT value FROM entries WHERE key = ?')
      const iterateStagedKv = stagingDb.prepare('SELECT key, value FROM entries ORDER BY rowid')
      const stagePluginStorage = stagingDb.prepare(
        'INSERT INTO plugin_storage_entries(namespace, storage_key, payload, owner) VALUES (?, ?, ?, ?)',
      )
      const iterateStagedPluginStorage = stagingDb.prepare(
        'SELECT namespace, storage_key, payload, owner FROM plugin_storage_entries ORDER BY rowid',
      )
      const bytesReceived = await readBackupEntries(dataSource, options, (name, data) => {
        if (seenNonAssets.has(name)) throw new Error(`Duplicate backup entry: ${name}`)
        if (name.startsWith('inlay/')) {
          const suffix = name.slice('inlay/'.length)
          const dot = suffix.lastIndexOf('.')
          const id = suffix.slice(0, dot)
          if (isInvalidPathSegment(name) || dot <= 0 || !isSafeInlayId(id)) {
            throw new Error(`Invalid inlay backup entry name: ${name}`)
          }
          writeStagingInlayFileSync(id, suffix.slice(dot + 1), data)
          assetsRestored += 1
        } else if (name.startsWith('inlay_sidecar/')) {
          const id = name.slice('inlay_sidecar/'.length)
          if (!isSafeInlayId(id)) throw new Error(`Invalid inlay sidecar backup entry name: ${name}`)
          sidecarMap.set(id, JSON.parse(data.toString('utf8')))
        } else if (name.startsWith('inlay_meta/')) {
          const id = name.slice('inlay_meta/'.length)
          if (!isSafeInlayId(id)) throw new Error('Invalid legacy inlay metadata entry')
          const meta = normalizeInlayMeta(JSON.parse(data.toString('utf8')))
          if (!meta) throw new Error('Invalid legacy inlay metadata')
          legacyInlayMetadata.set(id, meta)
        } else if (name === 'encryption.risudat') {
          encryptionMarker = data
        } else if (name === 'database.risudat') {
          databaseRaw = data
        } else if (name === PLUGIN_STORAGE_BACKUP_MANIFEST) {
          const manifest = JSON.parse(data.toString('utf-8'))
          if (manifest?.version !== 1) throw new Error('Unsupported plugin storage backup manifest')
          hasPluginStorageSnapshot = true
        } else if (name.startsWith(PLUGIN_STORAGE_BACKUP_PREFIX)) {
          const [, namespace, encodedKey] = name.split('/')
          if (!PLUGIN_STORAGE_BACKUP_NAMESPACES.includes(namespace) || encodedKey === undefined) {
            throw new Error(`Invalid plugin storage backup entry name: ${name}`)
          }
          const { value, owner } = decodeMessagePack(data)
          stagePluginStorage.run(
            namespace,
            Buffer.from(encodedKey, 'base64url').toString('utf-8'),
            value,
            owner ?? null,
          )
          hasPluginStorageEntries = true
        } else if (name.startsWith('coldstorage/') || name.startsWith('coldstorage_')) {
          stageColdStorage.run(normalizeColdStorageStorageKey(name), normalizeColdStorageBackupBuffer(data, name))
        } else {
          if (isInvalidPathSegment(name) || name !== path.basename(name)) {
            throw new Error(`Invalid asset backup entry name: ${name}`)
          }
          // Like missing-asset restore, keep the last entry for each filename.
          stageAsset.run(`assets/${name}`, data)
          return
        }
        seenNonAssets.add(name)
      })
      if (databaseRaw === null) throw new Error('Backup does not contain database.risudat')
      if (!hasPluginStorageSnapshot && hasPluginStorageEntries) {
        throw new Error('Plugin storage backup entries require a manifest')
      }
      const inlayIds = new Set([...stagedInlayPaths.keys(), ...sidecarMap.keys(), ...legacyInlayMetadata.keys()])
      for (const id of inlayIds) {
        const filePath = stagedInlayPaths.get(id)
        const info = normalizeInlayInfo(
          id,
          {
            ext: filePath ? path.extname(filePath).slice(1) : 'bin',
            ...sidecarMap.get(id),
          },
          legacyInlayMetadata.get(id),
        )
        if (isInlayMediaType(info.type)) {
          fsSync.writeFileSync(stagingSidecarPath(id), JSON.stringify(info))
        } else if (filePath) {
          fsSync.rmSync(filePath, { force: true })
          assetsRestored -= 1
        }
      }
      if (encryptionMarker !== null) databaseRaw = await decryptAccountBackup(databaseRaw, encryptionMarker)
      // install() is synchronous so relational writes share the replacement transaction.
      const preparedDatabase = await prepareDatabaseProjection(databaseRaw, {
        getStagedValue(key) {
          const row = getStagedKv.get(key)
          return row ? Buffer.from(row.value) : null
        },
      })

      // An in-flight compression would write its result into the swapped-in tree.
      if (isInlayCompressionRunning()) {
        const error = new Error('Inlay compression is running; try the restore again after it finishes')
        error.statusCode = 409
        throw error
      }

      // Snapshot only after validation, so a malformed upload never rotates backups.
      createBackupAndRotate()

      // Swap the inlay tree just before commit; a failed transaction restores the old tree.
      await ensureInlayDir()
      kvSet(INLAY_SWAP_KEY, Buffer.from('1'))
      await fs.rename(inlayDir, backupInlayDir)
      await fs.rename(stagingDir, inlayDir)
      withTransaction(sqliteDb, () => {
        kvDel(INLAY_SWAP_KEY)
        kvDelPrefix('assets/')
        kvDelPrefix('drafts/')
        for (const row of iterateStagedKv.iterate()) {
          if (!row.key.startsWith('assets/')) continue
          kvSet(row.key, row.value)
          assetsRestored += 1
        }
        preparedDatabase.install()
        if (hasPluginStorageSnapshot) {
          function* stagedPluginStorage() {
            for (const row of iterateStagedPluginStorage.iterate()) {
              yield {
                namespace: row.namespace,
                key: row.storage_key,
                value: row.payload,
                ...(typeof row.owner === 'string' ? { owner: row.owner } : {}),
              }
            }
          }
          replacePluginStorage(stagedPluginStorage())
        }
      })
      await fs.rm(backupInlayDir, { recursive: true, force: true }).catch(() => {})
      syncTrashRetention()
      const { coldStorageFailed, pluginStorageColdFailed, skippedSaveBlocks } = preparedDatabase
      try {
        checkpointWal('TRUNCATE')
      } catch (error) {
        // The restore is already committed, so running out of disk space here must not report it as failed.
        logger.warn('[Backup Import] WAL checkpoint after import failed:', error)
      }
      logger.info(
        `[Backup Import] Complete: ${assetsRestored} assets restored, ` +
          `${(bytesReceived / 1024 / 1024).toFixed(1)}MB processed`,
      )
      if (coldStorageFailed > 0) {
        logger.error(`[Backup Import] ${coldStorageFailed} cold storage reference(s) could not be restored`)
      }
      if (pluginStorageColdFailed > 0) {
        logger.error(`[Backup Import] ${pluginStorageColdFailed} plugin storage item(s) could not be restored`)
      }
      return { assetsRestored, bytesReceived, coldStorageFailed, pluginStorageColdFailed, skippedSaveBlocks }
    } catch (error) {
      rollBackInlaySwap(inlaySwap)
      await fs.rm(stagingDir, { recursive: true, force: true }).catch(() => {})
      throw error
    } finally {
      stagingDb?.close()
      await fs.rm(stagingDatabasePath, { force: true }).catch(() => {})
    }
  }
  return {
    importBackupFromSource,
  }
}

async function readExactly(handle, buffer, position) {
  let offset = 0
  while (offset < buffer.length) {
    const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, position + offset)
    if (bytesRead === 0) throw new Error('Backup stream ended with an incomplete entry')
    offset += bytesRead
  }
}

function readExactlySync(fd, buffer, position) {
  let offset = 0
  while (offset < buffer.length) {
    const bytesRead = fsSync.readSync(fd, buffer, offset, buffer.length - offset, position + offset)
    if (bytesRead === 0) throw new Error('Backup stream ended with an incomplete entry')
    offset += bytesRead
  }
}

// Scan the whole backup first so a malformed file adds no assets.
async function restoreMissingAssetsFromBackupFile({
  db,
  filePath,
  missingBasenames,
  onProgress = null,
  beforeRestore = null,
}) {
  const result = {
    referencedMissing: missingBasenames.size,
    assetsFound: 0,
    assetsUnavailable: 0,
    assetsRestored: 0,
    restoredBytes: 0,
    skippedExisting: 0,
    skippedHashMismatch: 0,
  }
  if (!missingBasenames.size) return result
  const handle = await fs.open(filePath, 'r')
  try {
    const stat = await handle.stat()
    const descriptors = new Map()
    let position = 0
    while (position < stat.size) {
      const length = Buffer.allocUnsafe(4)
      await readExactly(handle, length, position)
      const nameLength = entryNameLength(length)
      const header = Buffer.allocUnsafe(nameLength + 4)
      await readExactly(handle, header, position + 4)
      const name = header.toString('utf8', 0, nameLength)
      const dataLength = header.readUInt32LE(nameLength)
      const dataPosition = position + 8 + nameLength
      const nextPosition = dataPosition + dataLength
      if (nextPosition > stat.size) throw new Error(`Truncated backup entry: ${name}`)
      if (missingBasenames.has(name)) descriptors.set(name, { dataPosition, dataLength })
      position = nextPosition
      onProgress?.(position, stat.size)
    }
    const restoreBytes = Array.from(descriptors.values()).reduce((sum, entry) => sum + entry.dataLength, 0)
    await beforeRestore?.(restoreBytes)
    const insert = db.prepare('INSERT OR IGNORE INTO kv (key, value, updated_at) VALUES (?, ?, ?)')
    result.assetsFound = descriptors.size
    result.assetsUnavailable = missingBasenames.size - descriptors.size
    withTransaction(db, () => {
      const now = Date.now()
      for (const [name, { dataLength, dataPosition }] of descriptors) {
        const value = Buffer.allocUnsafe(dataLength)
        readExactlySync(handle.fd, value, dataPosition)
        const expected = name.match(/^([0-9a-f]{64})\.[^/]+$/)?.[1]
        if (expected && hash('sha256', value) !== expected) {
          result.skippedHashMismatch++
        } else if (insert.run(`assets/${name}`, value, now).changes) {
          result.assetsRestored++
          result.restoredBytes += dataLength
        } else {
          result.skippedExisting++
        }
      }
    })
    return result
  } finally {
    await handle.close()
  }
}

export { createBackupRestoreService, restoreMissingAssetsFromBackupFile }
