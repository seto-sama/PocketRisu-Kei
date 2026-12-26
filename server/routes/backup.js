import { db as sqliteDb, kvList, kvGet, kvSet, kvDel, kvDelPrefix, checkpointWal, kvListWithSizes } from '../db.js'
import path from 'node:path'
import fs from 'node:fs/promises'
import { createReadStream, createWriteStream as createFsWriteStream } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createPluginStorageBackupEntries, encodeBackupEntryHeader } from '../backupFormat.js'
import { decodeRisuSave, encodeRisuSave } from '../utils/risuSave.js'
import { createBackupRestoreService, restoreMissingAssetsFromBackupFile } from '../dataRestore/index.js'
import { logger } from '../logs/logs.js'
import { buildSettingsBackupPlan } from '../settingsBackup.js'
import { exportPromptPresetSelection } from '../../shared/promptPresetSelection.mjs'
import {
  STORED_ASSET_PREFIX,
  collectDatabaseAssetBasenames,
  collectStoredAssetBasenames,
  collectPersistentPluginAssetBasenames,
  assetBasename,
} from '../assetReferences.js'
import { normalizeBackupNote, setBackupNote, readBackupNotes, getBackupNote, deleteBackupNote } from '../backupNotes.js'
import { codes as API_ERROR_CODES, createApiError, normalizeApiError, sendApiError } from '../utils/apiErrors.js'
import { createProgressiveJson, startNdjson } from '../utils/progressiveJson.js'
import { withExportColorSchemes } from '../utils/colorScheme.js'
import { getMimeFromExt } from '../utils/mime.js'
import { watchUploadStall } from '../uploadStall.js'

function createProgressWriter(res) {
  let lastWrite = 0
  return (bytes, totalBytes) => {
    const now = Date.now()
    if (now - lastWrite < 200 && bytes !== totalBytes) return
    lastWrite = now
    res.write(JSON.stringify({ type: 'progress', bytes, totalBytes }) + '\n')
  }
}

// Once an NDJSON response has started, a failure can only travel as its final record.
function endStreamWithError(res, caught, fallbackMessage) {
  const error = normalizeApiError(caught)
  try {
    res.end(
      JSON.stringify({
        type: 'error',
        message: error?.message || fallbackMessage,
        ...(error?.code ? { code: error.code } : {}),
        ...(error?.details ? { details: error.details } : {}),
      }) + '\n',
    )
  } catch {}
}

function installBackupRoutes(
  app,
  {
    storage,
    backupLocation,
    downloadable,
    savePath,
    inlayService,
    authenticated,
    writable,
    queueStorageOperation,
    broadcastDatabaseInvalidated,
    broadcastBookmarksInvalidated,
  },
) {
  const {
    appDataStore,
    snapshots,
    prepareDatabaseExport,
    normalizeLegacyDatabaseProjection,
    normalizeColdStorageStorageKey,
    normalizeColdStorageBackupBuffer,
    syncTrashRetention,
  } = storage
  const { bookmarkStore } = appDataStore
  const { inlayDir, normalizeInlayExt, isSafeInlayId, ensureInlayDir, listInlayFiles, getInlaySidecarPath } =
    inlayService
  const { backupState, BACKUP_FILENAME_REGEX } = backupLocation
  const BACKUP_IMPORT_MAX_BYTES = Number(process.env.RISU_BACKUP_IMPORT_MAX_BYTES ?? '0')
  const BACKUP_DISK_HEADROOM = 2

  // Request and socket timeouts are off during import, so a vanished client needs its own cutoff.
  const BACKUP_UPLOAD_STALL_MS = Number(process.env.RISU_BACKUP_UPLOAD_STALL_MS) || 2 * 60 * 1000
  const BACKUP_NDJSON_HEARTBEAT_MS = Math.max(100, Number(process.env.BACKUP_NDJSON_HEARTBEAT_MS ?? '5000') || 5000)
  let importInProgress = false

  async function requireRestoreSpace(bytes) {
    const stats = await fs.statfs(savePath).catch(() => null)
    if (!stats) return
    const available = stats.bavail * stats.bsize
    const required = bytes * BACKUP_DISK_HEADROOM
    if (available < required) throw createApiError(API_ERROR_CODES.INSUFFICIENT_STORAGE, 507, { available, required })
  }

  function createBackupProgressWriter(res) {
    const lastPercentByStage = new Map()
    return progress => {
      if (res.destroyed || res.writableEnded) throw new Error('Client disconnected during backup')
      if (progress.stage === 'compressing' || progress.stage === 'writing') {
        const percent = progress.totalBytes > 0 ? Math.floor((progress.bytes / progress.totalBytes) * 100) : 100
        if (lastPercentByStage.get(progress.stage) === percent) return
        lastPercentByStage.set(progress.stage, percent)
      }
      res.write(JSON.stringify({ type: 'progress', ...progress }) + '\n')
    }
  }
  async function* generateBackupEntries(plan, onProgress) {
    let bytes = 0
    for (const entry of plan.entries) {
      const header = encodeBackupEntryHeader(entry.backupName, entry.size)
      yield header
      bytes += header.length
      const source =
        entry.kind === 'kv'
          ? [kvGet(entry.key)]
          : entry.kind === 'buffer'
            ? [entry.buffer]
            : createReadStream(entry.sourcePath)
      let entryBytes = 0
      for await (const chunk of source) {
        if (!chunk) throw new Error(`Backup entry not found: ${entry.backupName}`)
        yield chunk
        entryBytes += chunk.length
        bytes += chunk.length
        onProgress?.({ bytes, totalBytes: plan.totalBytes })
      }
      if (entryBytes !== entry.size) throw new Error(`Backup entry changed: ${entry.backupName}`)
    }
  }

  async function prepareImportedDatabaseProjection(raw, context) {
    const skippedSaveBlocks = []
    const decoded = await decodeRisuSave(raw, { skippedBlocks: skippedSaveBlocks })
    if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) {
      throw new TypeError('Imported database projection must be an object')
    }
    const { database, coldRestoreResult } = normalizeLegacyDatabaseProjection(decoded, context)
    return {
      coldStorageFailed: coldRestoreResult.characters.failed,
      pluginStorageColdFailed: coldRestoreResult.pluginStorage.failed,
      skippedSaveBlocks,
      install() {
        bookmarkStore.replaceDatabaseCompatibility(database)
        appDataStore.replaceFromProjection(database)
      },
    }
  }

  const { importBackupFromSource } = createBackupRestoreService({
    savePath,
    inlayDir,
    sqliteDb,
    kvGet,
    kvSet,
    kvDel,
    kvDelPrefix,
    checkpointWal,
    createBackupAndRotate: snapshots.createBackupAndRotate,
    syncTrashRetention,
    prepareDatabaseProjection: prepareImportedDatabaseProjection,
    replacePluginStorage: appDataStore.replacePluginStorage,
    normalizeInlayExt,
    isSafeInlayId,
    ensureInlayDir,
    isInlayCompressionRunning: () => inlayService.getCompressionStatus().running,
    normalizeColdStorageStorageKey,
    normalizeColdStorageBackupBuffer,
    logger,
  })

  async function restoreBackup(req, res, options, source = req) {
    const { assetsRestored, coldStorageFailed, pluginStorageColdFailed, skippedSaveBlocks } =
      await queueStorageOperation(() => importBackupFromSource(source, options))
    broadcastDatabaseInvalidated(req, { allChats: true })
    broadcastBookmarksInvalidated(req)
    const result = { ok: true, assetsRestored, coldStorageFailed, pluginStorageColdFailed, skippedSaveBlocks }
    if (options.onProgress) res.end(JSON.stringify({ type: 'done', ...result }) + '\n')
    else res.json(result)
  }

  function readBackupSnapshot({ mode, target, moduleAssets }) {
    return queueStorageOperation(() => {
      prepareDatabaseExport()
      if (!appDataStore.getState().initialized) throw createApiError(API_ERROR_CODES.DATABASE_NOT_FOUND, 500)
      const database = appDataStore.exportProjection({ includeMessages: mode !== 'settings' })
      const assetRows = kvListWithSizes(STORED_ASSET_PREFIX)
      // Upstream exports keep includedInSave only inside pluginCustomStorage.
      const pluginStorage = target === 'upstream' ? [] : Array.from(appDataStore.exportPluginStorage())
      if (mode === 'settings') {
        const plan = buildSettingsBackupPlan({
          database,
          assetRows,
          pluginStorage,
          includeModuleAssets: moduleAssets !== '0',
        })
        return { ...plan, pluginStorage }
      }
      bookmarkStore.projectDatabaseCompatibility(database)
      if (mode === 'partial') return partialBackup(database, assetRows, pluginStorage)
      return { database, includedAssets: assetRows, pluginStorage }
    })
  }

  function partialBackup(database, assetRows, pluginStorage) {
    const imageDatabase = {
      customBackground: database.customBackground,
      commandPalette: database.commandPalette,
      userIcon: database.userIcon,
      characters: (database.characters ?? []).map(character => ({
        image: character?.image,
        trashFolder: character?.trashFolder,
      })),
      personas: (database.personas ?? []).map(persona => ({ icon: persona?.icon })),
      characterOrder: database.characterOrder,
      botPresets: (database.botPresets ?? []).map(preset => ({ image: preset?.image })),
    }
    const referencedNames = collectDatabaseAssetBasenames(imageDatabase, { assetsOnly: true })
    for (const name of collectPersistentPluginAssetBasenames(pluginStorage)) {
      if (getMimeFromExt(path.extname(name).slice(1)).startsWith('image/')) referencedNames.add(name)
    }
    const includedAssets = assetRows.filter(asset => referencedNames.has(assetBasename(asset.key)))
    const includedNames = new Set(includedAssets.map(asset => assetBasename(asset.key)))
    return {
      database,
      includedAssets,
      missingAssets: [...referencedNames.difference(includedNames)],
    }
  }

  async function encodePortableDatabase(database, onCompress) {
    return encodeRisuSave(withExportColorSchemes(exportPromptPresetSelection(database)), onCompress)
  }
  app.get('/api/backup/export/settings-estimate', authenticated, async (req, res) => {
    const plan = await readBackupSnapshot({ mode: 'settings' })
    const encodedDatabase = await encodePortableDatabase(plan.database)
    const pluginStorageBytes = createPluginStorageBackupEntries(plan.pluginStorage).reduce(
      (sum, entry) => sum + entry.size,
      0,
    )
    res.json({ ...plan.breakdown, dbBytes: encodedDatabase.length, pluginStorageBytes })
  })
  const preparedExports = new Map()
  const PREPARED_EXPORT_TTL_MS = 60_000
  const MAX_PREPARED_EXPORTS = 4

  async function prepareBackupExport(options, onProgress) {
    const upstream = options.target === 'upstream'
    const settingsOnly = options.mode === 'settings'
    const partialOnly = options.mode === 'partial'
    onProgress?.({ stage: 'saving' })
    const { database, includedAssets, pluginStorage, missingAssets = [] } = await readBackupSnapshot(options)
    onProgress?.({ stage: 'preparing' })
    const skipInlay = settingsOnly || partialOnly || upstream
    const inlayFiles = skipInlay ? [] : await listInlayFiles()
    const inlayEntries = await Promise.all(
      inlayFiles.map(async entry => {
        const stat = await fs.stat(entry.filePath)
        return {
          kind: 'file',
          sourcePath: entry.filePath,
          backupName: `inlay/${entry.id}.${entry.ext}`,
          sortKey: `inlay/${entry.id}`,
          size: stat.size,
        }
      }),
    )
    const sidecarEntries = await Promise.all(
      inlayFiles.map(async entry => {
        const sidecarPath = getInlaySidecarPath(entry.id)
        try {
          const stat = await fs.stat(sidecarPath)
          return {
            kind: 'sidecar',
            sourcePath: sidecarPath,
            backupName: `inlay_sidecar/${entry.id}`,
            sortKey: `inlay_sidecar/${entry.id}`,
            size: stat.size,
          }
        } catch {
          return null
        }
      }),
    )
    const namespacedEntries = [
      ...includedAssets.map(entry => ({
        kind: 'kv',
        key: entry.key,
        backupName: path.basename(entry.key),
        sortKey: entry.key,
        size: entry.size,
      })),
      ...(upstream || partialOnly ? [] : createPluginStorageBackupEntries(pluginStorage)),
      ...inlayEntries,
      ...sidecarEntries.filter(Boolean),
    ].sort((a, b) => a.sortKey.localeCompare(b.sortKey))
    const databaseEntry = { kind: 'buffer', backupName: 'database.risudat', size: 0 }
    const entries = [...namespacedEntries, databaseEntry]
    const baseBytes = entries.reduce((sum, entry) => {
      return sum + 8 + Buffer.byteLength(entry.backupName, 'utf-8') + entry.size
    }, 0)
    databaseEntry.buffer = await encodePortableDatabase(
      database,
      onProgress &&
        ((bytes, totalBytes, compressedBytes) => {
          onProgress({ stage: 'compressing', bytes, totalBytes, backupBytes: baseBytes + compressedBytes })
        }),
    )
    databaseEntry.size = databaseEntry.buffer.length
    const totalBytes = baseBytes + databaseEntry.size
    const filenameBase = settingsOnly ? 'risu-settings' : partialOnly ? 'risu-backup-partial' : 'risu-backup'
    const filenameSuffix = upstream && !settingsOnly && !partialOnly ? '-upstream' : ''
    const plan = {
      entries,
      assetCount: namespacedEntries.length,
      totalBytes,
      missingAssets,
      filename: `${filenameBase}-${Date.now()}${filenameSuffix}.bin`,
    }
    onProgress?.({ stage: 'ready', bytes: plan.totalBytes, totalBytes: plan.totalBytes })
    return plan
  }

  function takePreparedExport(id) {
    const entry = preparedExports.get(id)
    if (!entry?.plan) throw createApiError(API_ERROR_CODES.BACKUP_NOT_FOUND, 404)
    clearTimeout(entry.timer)
    preparedExports.delete(id)
    return entry.plan
  }
  app.post('/api/backup/export/prepare', writable, async (req, res) => {
    if (preparedExports.size >= MAX_PREPARED_EXPORTS) {
      return res.status(429).json({ error: 'Too many prepared backup exports' })
    }
    const id = randomUUID()
    const entry = { plan: null, timer: null }
    preparedExports.set(id, entry)
    startNdjson(res)
    try {
      entry.plan = await prepareBackupExport(req.query, createBackupProgressWriter(res))
      // Discard the compressed DB if the browser never follows the download link.
      entry.timer = setTimeout(() => preparedExports.delete(id), PREPARED_EXPORT_TTL_MS)
      entry.timer.unref()
      const download = {
        url: `/api/backup/export?prepared=${id}`,
        missingAssets: entry.plan.missingAssets,
      }
      res.end(JSON.stringify({ type: 'done', ...download }) + '\n')
    } catch (error) {
      preparedExports.delete(id)
      endStreamWithError(res, error)
    }
  })
  app.get('/api/backup/export', downloadable, async (req, res, next) => {
    try {
      const plan = req.query.prepared ? takePreparedExport(req.query.prepared) : await prepareBackupExport(req.query)
      const { assetCount, totalBytes, filename } = plan
      res.setHeader('content-type', 'application/octet-stream')
      res.setHeader('content-disposition', `attachment; filename="${filename}"`)
      res.setHeader('content-length', totalBytes)
      res.setHeader('x-risu-backup-assets', assetCount)
      res.flushHeaders()
      await pipeline(Readable.from(generateBackupEntries(plan), { objectMode: false }), res)
    } catch (error) {
      if (!res.destroyed && !res.writableEnded) next(error)
    }
  })
  app.post('/api/backup/import/prepare', writable, async (req, res) => {
    if (importInProgress) return sendApiError(res, 409, API_ERROR_CODES.BACKUP_IMPORT_IN_PROGRESS)
    const size = Number(req.body?.size ?? 0)
    if (BACKUP_IMPORT_MAX_BYTES > 0 && size > BACKUP_IMPORT_MAX_BYTES) {
      return sendApiError(res, 413, API_ERROR_CODES.BACKUP_TOO_LARGE, { maxBytes: BACKUP_IMPORT_MAX_BYTES })
    }
    if (size > 0) await requireRestoreSpace(size)
    res.json({ ok: true })
  })
  app.post('/api/backup/import', writable, async (req, res, next) => {
    if (importInProgress) return sendApiError(res, 409, API_ERROR_CODES.BACKUP_IMPORT_IN_PROGRESS)
    importInProgress = true
    const httpServer = req.socket.server
    const prevRequestTimeout = httpServer?.requestTimeout
    req.socket.setTimeout(0)
    req.socket.setKeepAlive(true)
    if (httpServer) httpServer.requestTimeout = 0

    // Stream NDJSON so a reverse proxy does not time out into a 502 during post-upload work.
    const wantsNdjson = String(req.headers['accept'] ?? '').includes('application/x-ndjson')
    let heartbeatTimer = null
    const stall = watchUploadStall(req, BACKUP_UPLOAD_STALL_MS)
    try {
      const contentType = String(req.headers['content-type'] ?? '')
      if (
        contentType &&
        !contentType.includes('application/x-risu-backup') &&
        !contentType.includes('application/octet-stream')
      ) {
        res.status(415).json({ error: 'Unsupported backup content-type' })
        return
      }
      const contentLength = Number(req.headers['content-length'] ?? '0')
      if (BACKUP_IMPORT_MAX_BYTES > 0 && Number.isFinite(contentLength) && contentLength > BACKUP_IMPORT_MAX_BYTES) {
        return sendApiError(res, 413, API_ERROR_CODES.BACKUP_TOO_LARGE, { maxBytes: BACKUP_IMPORT_MAX_BYTES })
      }
      if (wantsNdjson) {
        startNdjson(res)

        // Keepalive for silent phases (commit, inlay swap, cold storage migration).
        heartbeatTimer = setInterval(() => {
          if (!res.writableEnded) res.write('{"type":"heartbeat"}\n')
        }, BACKUP_NDJSON_HEARTBEAT_MS)
      }
      await restoreBackup(req, res, {
        maxBytes: BACKUP_IMPORT_MAX_BYTES,
        totalBytes: Number.isFinite(contentLength) ? contentLength : 0,
        onProgress: wantsNdjson ? createProgressWriter(res) : null,
      })
    } catch (error) {
      if (wantsNdjson && res.headersSent) endStreamWithError(res, error, 'backup import failed')
      else next(error)
    } finally {
      stall.stop()
      if (heartbeatTimer) clearInterval(heartbeatTimer)
      importInProgress = false
      if (httpServer && prevRequestTimeout !== undefined) httpServer.requestTimeout = prevRequestTimeout
    }
  })
  app.post('/api/backup/server', writable, async (req, res) => {
    startNdjson(res)
    // Throws once the client disconnects, which also stops the file pipeline.
    const writeProgress = createBackupProgressWriter(res)
    let tmpPath
    try {
      const plan = await prepareBackupExport({}, writeProgress)
      const { filename, missingAssets } = plan
      const stats = await fs.statfs(backupState.backupsDir).catch(error => {
        console.warn('[Backup] pre-flight disk check failed:', error)
      })
      if (stats) {
        const required = Math.ceil(plan.totalBytes * 1.05)
        const free = stats.bsize * stats.bavail
        if (free < required) throw createApiError(API_ERROR_CODES.INSUFFICIENT_STORAGE, 507, { required, free })
      }
      const finalPath = path.join(backupState.backupsDir, filename)
      tmpPath = finalPath + '.tmp'
      const entries = generateBackupEntries(plan, progress => writeProgress({ stage: 'writing', ...progress }))
      await pipeline(Readable.from(entries, { objectMode: false }), createFsWriteStream(tmpPath))
      await fs.rename(tmpPath, finalPath)
      const stat = await fs.stat(finalPath)
      const note = normalizeBackupNote(req.body?.note)
      if (note) setBackupNote(backupState.backupsDir, 'server', filename, note)
      console.log(`[Server Backup] Saved: ${filename} (${(stat.size / 1024 / 1024).toFixed(1)} MB)`)
      res.end(JSON.stringify({ type: 'done', ok: true, filename, size: stat.size, note, missingAssets }) + '\n')
    } catch (error) {
      if (tmpPath) await fs.rm(tmpPath, { force: true })
      endStreamWithError(res, error)
    }
  })
  app.get('/api/backup/server', authenticated, async (req, res) => {
    const output = createProgressiveJson(req, res)
    try {
      const files = await fs.readdir(backupState.backupsDir, { withFileTypes: true }).catch(error => {
        if (error.code === 'ENOENT') return []
        throw error
      })
      const names = files
        .filter(entry => entry.isFile() && BACKUP_FILENAME_REGEX.test(entry.name))
        .map(entry => entry.name)
        .sort((a, b) => Number(b.match(/\d+/)[0]) - Number(a.match(/\d+/)[0]))
      const notes = readBackupNotes(backupState.backupsDir)
      const backups = []
      for (const filename of names) {
        const stat = await fs.stat(path.join(backupState.backupsDir, filename)).catch(error => {
          if (error.code === 'ENOENT') return null
          throw error
        })
        if (!stat) continue
        const entry = {
          filename,
          size: stat.size,
          createdAt: Number(filename.match(/\d+/)[0]),
          note: getBackupNote(notes, 'server', filename),
        }
        backups.push(entry)
        if (!(await output.update({ backups: [entry] }))) return
      }
      output.finish({ backups })
    } catch (error) {
      output.fail(error)
    }
  })
  app.patch('/api/backup/server/:filename', writable, async (req, res) => {
    if (typeof req.body?.note !== 'string') return res.status(400).json({ error: 'A note is required' })
    const filePath = serverBackupPath(req, res)
    if (!filePath) return
    try {
      await fs.access(filePath)
    } catch {
      return sendApiError(res, 404, API_ERROR_CODES.BACKUP_NOT_FOUND)
    }
    res.json({ note: setBackupNote(backupState.backupsDir, 'server', req.params.filename, req.body.note) })
  })

  function serverBackupPath(req, res) {
    if (BACKUP_FILENAME_REGEX.test(req.params.filename)) return path.join(backupState.backupsDir, req.params.filename)
    sendApiError(res, 400, API_ERROR_CODES.INVALID_BACKUP_FILENAME)
  }

  function restoreFromServerBackup(restore) {
    return async (req, res, next) => {
      if (importInProgress) return sendApiError(res, 409, API_ERROR_CODES.BACKUP_IMPORT_IN_PROGRESS)
      importInProgress = true
      try {
        const filePath = serverBackupPath(req, res)
        if (!filePath) return
        const fileStat = await fs.stat(filePath).catch(() => undefined)
        if (!fileStat) return sendApiError(res, 404, API_ERROR_CODES.BACKUP_NOT_FOUND)
        await restore(req, res, filePath, fileStat)
      } catch (error) {
        if (!res.headersSent) next(error)
        else endStreamWithError(res, error)
      } finally {
        importInProgress = false
      }
    }
  }
  app.post(
    '/api/backup/server/:filename/restore',
    writable,
    restoreFromServerBackup(async (req, res, filePath, fileStat) => {
      await requireRestoreSpace(fileStat.size)
      startNdjson(res)
      const stream = createReadStream(filePath, { highWaterMark: 256 * 1024 })
      await restoreBackup(req, res, { totalBytes: fileStat.size, onProgress: createProgressWriter(res) }, stream)
    }),
  )
  app.post(
    '/api/backup/server/:filename/restore-assets',
    writable,
    restoreFromServerBackup(async (req, res, filePath) => {
      if (!appDataStore.getState().initialized) {
        sendApiError(res, 409, API_ERROR_CODES.DATABASE_NOT_FOUND)
        return
      }
      const referencedBasenames = collectStoredAssetBasenames(appDataStore, { assetsOnly: true })
      const currentBasenames = new Set(kvList(STORED_ASSET_PREFIX).map(assetBasename))
      const missingBasenames = referencedBasenames.difference(currentBasenames)
      startNdjson(res)
      const result = await restoreMissingAssetsFromBackupFile({
        db: sqliteDb,
        filePath,
        missingBasenames,
        onProgress: createProgressWriter(res),
        beforeRestore: requireRestoreSpace,
      })
      res.end(
        JSON.stringify({
          type: 'done',
          ok: true,
          referencedAssets: referencedBasenames.size,
          missingAssets: missingBasenames.size,
          ...result,
        }) + '\n',
      )
    }),
  )
  app.delete('/api/backup/server/:filename', writable, async (req, res) => {
    const filePath = serverBackupPath(req, res)
    if (!filePath) return
    try {
      await fs.unlink(filePath)
    } catch (err) {
      if (err.code === 'ENOENT') return sendApiError(res, 404, API_ERROR_CODES.BACKUP_NOT_FOUND)
      throw err
    }
    deleteBackupNote(backupState.backupsDir, 'server', req.params.filename)
    res.json({ ok: true })
  })
  app.get('/api/backup/server/:filename', downloadable, async (req, res, next) => {
    const filePath = serverBackupPath(req, res)
    if (!filePath) return
    const { filename } = req.params
    res.locals.skipCompression = true
    let stat
    try {
      stat = await fs.stat(filePath)
    } catch {
      return sendApiError(res, 404, API_ERROR_CODES.BACKUP_NOT_FOUND)
    }
    res.setHeader('content-type', 'application/octet-stream')
    res.setHeader('content-disposition', `attachment; filename="${filename}"`)
    res.setHeader('content-length', stat.size)
    const stream = createReadStream(filePath)
    res.once('close', () => stream.destroy())
    stream.once('error', error => {
      if (res.headersSent) res.destroy(error)
      else {
        res.removeHeader('Content-Length')
        res.removeHeader('Content-Disposition')
        next(error)
      }
    })
    stream.pipe(res)
  })
}

export { installBackupRoutes }
