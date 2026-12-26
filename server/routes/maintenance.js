import { hypaVectorCachePrefix } from '../../shared/cacheStorage.mjs'
import { checkpointDatabases, vacuumDatabase, withTransaction } from '../sqlite.js'
import {
  db as sqliteDb,
  kvBytes,
  kvCount,
  reclaimableChunkBytes,
  kvListWithSizes,
  kvDel,
  checkpointWal,
  estimateVacuumRequiredBytes,
  gcChunks,
} from '../db.js'
import { categorizeSaveTree, measureDatabasePages, measureSaveTree } from '../storageUsage.js'
import {
  STORED_ASSET_PREFIX,
  findOrphanAssets,
  collectStoredAssetBasenames,
  assetBasename,
  assetPaths,
  characterMedia,
  collectPersistentPluginAssetBasenames,
} from '../assetReferences.js'
import fs from 'node:fs/promises'
import path from 'node:path'
import { logger } from '../logs/logs.js'
import { codes, sendApiError } from '../utils/apiErrors.js'
import { getSaveDir } from '../saveDir.js'
import { statSync } from 'node:fs'
import { createProgressiveJson } from '../utils/progressiveJson.js'

function installMaintenanceRoutes(
  app,
  {
    authenticated,
    backupLocation,
    sumInlayFsBytes,
    appDataStore,
    writable,
    queueStorageOperation,
    databaseFiles = [{ db: sqliteDb, schema: 'main' }],
  },
) {
  const { backupState, DEFAULT_BACKUPS_DIR, BACKUP_FILENAME_REGEX } = backupLocation
  // risuai.db is measured per table by measureDatabasePages instead.
  const sideDatabases = databaseFiles.filter(({ db }) => db !== sqliteDb)

  function assetByteCounter(rows) {
    const sizes = new Map(rows.map(({ key, size }) => [assetBasename(key), size]))
    return (paths, seen = new Set()) => {
      let bytes = 0
      for (const path of paths) {
        const name = assetBasename(path)
        if (!name || seen.has(name)) continue
        seen.add(name)
        bytes += sizes.get(name) ?? 0
      }
      return bytes
    }
  }

  // Freelist pages stay in the file until VACUUM.
  function sideDatabaseUsage() {
    let bytes = 0,
      live = 0,
      reclaimable = 0
    for (const { db, schema } of sideDatabases) {
      const pageSize = db.prepare(`PRAGMA ${schema}.page_size`).get().page_size
      const pages = db.prepare(`PRAGMA ${schema}.page_count`).get().page_count
      const free = db.prepare(`PRAGMA ${schema}.freelist_count`).get().freelist_count
      bytes += pages * pageSize
      reclaimable += free * pageSize
      live = Math.max(live, (pages - free) * pageSize)
    }
    return { bytes, reclaimable, largestLive: live }
  }

  function logCheckpointFailures(label, failures) {
    for (const { location, error } of failures) {
      logger.warn(`[${label}] checkpoint failed for ${location}:`, error?.message || error)
    }
    return failures
  }
  const databaseFilesSize = () =>
    databaseFiles.reduce((sum, { db, schema }) => sum + (statSafe(db.location(schema))?.size ?? 0), 0)
  const walFilesSize = () =>
    databaseFiles.reduce((sum, { db, schema }) => sum + (statSafe(`${db.location(schema)}-wal`)?.size ?? 0), 0)
  // revenant.db sits in a folder, so match by top-level save/ entry.
  const saveEntries = (saveDir, files) => [
    ...new Set(files.map(({ db, schema }) => path.relative(saveDir, db.location(schema)).split(path.sep)[0])),
  ]

  // Keep this estimate in sync with server backup entries.
  function estimateServerBackupSize(inlayFsBytes) {
    const projectionBytes = appDataStore.getState().initialized ? appDataStore.estimateProjectionBytes() : 0
    return projectionBytes + kvBytes(STORED_ASSET_PREFIX) + inlayFsBytes
  }

  function statSafe(p) {
    try {
      return statSync(p)
    } catch {
      return null
    }
  }

  async function diskFreeStat(dirPath) {
    try {
      const sf = await fs.statfs(dirPath)
      return { free: sf.bsize * sf.bavail, total: sf.bsize * sf.blocks }
    } catch {
      return { free: null, total: null }
    }
  }

  // File backups are optional to the dashboard; an unreadable directory counts as empty.
  async function scanFileBackups(backupsDir) {
    const entries = await fs.readdir(backupsDir, { withFileTypes: true }).catch(() => [])
    const stats = await Promise.all(
      entries
        .filter(entry => entry.isFile() && BACKUP_FILENAME_REGEX.test(entry.name))
        .map(entry => fs.stat(path.join(backupsDir, entry.name)).catch(() => null)),
    )
    const result = { count: 0, totalSize: 0, oldest: null, newest: null }
    for (const st of stats) {
      if (!st) continue
      result.count++
      result.totalSize += st.size
      if (!result.oldest || st.mtimeMs < result.oldest) result.oldest = st.mtimeMs
      if (!result.newest || st.mtimeMs > result.newest) result.newest = st.mtimeMs
    }
    return result
  }
  app.get('/api/database/stats', authenticated, async (req, res) => {
    const output = createProgressiveJson(req, res)
    try {
      if (output.closed) return
      const backupsDir = backupState.backupsDir
      const saveDir = getSaveDir()
      const dbFilePath = sqliteDb.location()
      const files = {
        db: statSafe(dbFilePath)?.size ?? 0,
        // Manual WAL cleanup truncates every database file, so report their sum.
        wal: walFilesSize(),
        shm: statSafe(dbFilePath + '-shm')?.size ?? 0,
      }
      const disk = await diskFreeStat(saveDir)
      // Backups on another filesystem don't count toward save/'s disk usage.
      let backupDisk
      if (backupsDir === DEFAULT_BACKUPS_DIR) {
        backupDisk = { ...disk, path: backupsDir, sameAsSaveDir: true }
      } else {
        const bDisk = await diskFreeStat(backupsDir)
        const backupStat = statSafe(backupsDir)
        const sameAsSaveDir = !!backupStat && statSafe(saveDir)?.dev === backupStat.dev
        backupDisk = { ...bDisk, path: backupsDir, sameAsSaveDir }
      }
      const stats = { files, disk, backupDisk, etag: appDataStore.getState().projectionEtag }

      // The backup tab needs capacity first, then only the size estimate.
      if (req.query?.scope === 'backup') {
        if (!(await output.update(stats))) return
        const inlayFsBytes = await sumInlayFsBytes()
        Object.assign(stats, { estimatedBackupSize: estimateServerBackupSize(inlayFsBytes), inlayFsBytes })
        await output.update(stats)
        return output.finish(stats)
      }
      const storedAssets = kvListWithSizes(STORED_ASSET_PREFIX)
      const { kvRows, kvTotalBytes } = sqliteDb
        .prepare('SELECT COUNT(*) AS kvRows, COALESCE(SUM(LENGTH(value)), 0) AS kvTotalBytes FROM kv')
        .get()
      const orphan = { count: 0, totalSize: 0, available: false }
      if (appDataStore.getState().initialized) {
        const victims = findOrphanAssets(storedAssets, collectStoredAssetBasenames(appDataStore))
        orphan.count = victims.length
        orphan.totalSize = victims.reduce((sum, asset) => sum + asset.size, 0)
        orphan.available = true
      }

      // Backups inside save/ are excluded here and counted once as their own row.
      const saveTree = categorizeSaveTree(await measureSaveTree(saveDir, { exclude: backupsDir }), {
        database: saveEntries(saveDir, [{ db: sqliteDb, schema: 'main' }]),
        logs: saveEntries(saveDir, sideDatabases),
      })
      const fileBackups = await scanFileBackups(backupsDir)
      if (output.closed) return

      // Read SQLite page metrics without yielding; filesystem sizes were sampled above.
      const {
        page_size: pageSize,
        page_count: pageCount,
        freelist_count: freelistCount,
        journal_mode: journalMode,
        auto_vacuum: autoVacuum,
      } = sqliteDb
        .prepare(
          `
                SELECT * FROM pragma_page_size, pragma_page_count, pragma_freelist_count,
                    pragma_journal_mode, pragma_auto_vacuum
            `,
        )
        .get()
      const reclaimable = freelistCount * pageSize
      const orphanChunkBytes = reclaimableChunkBytes()
      const storage = measureDatabasePages(sqliteDb)
      // Attribute unreferenced chunks to reclaimable space until gc removes them.
      const orphanShare = Math.min(orphanChunkBytes, storage.snapshots ?? 0)
      storage.snapshots = (storage.snapshots ?? 0) - orphanShare
      storage.reclaimable = (storage.reclaimable ?? 0) + orphanShare
      // Pages still in the WAL are already counted above, so only the excess is journal.
      storage.journal = Math.max(0, saveTree.database - pageCount * pageSize)
      storage.inlays = (storage.inlays ?? 0) + saveTree.inlays
      const side = sideDatabaseUsage()
      // Free pages inside the log and Revenant files are reclaimable, not log data.
      storage.logs = Math.max(0, saveTree.logs - side.reclaimable)
      storage.reclaimable = (storage.reclaimable ?? 0) + side.reclaimable
      storage.drive = saveTree.drive
      storage.other = (storage.other ?? 0) + saveTree.other
      if (backupDisk.sameAsSaveDir !== false) storage.fileBackups = fileBackups.totalSize
      Object.assign(stats, {
        sqlite: { pageSize, pageCount, freelistCount, reclaimable, journalMode, autoVacuum },
        chunks: { orphanBytes: orphanChunkBytes },
        sideDatabases: { bytes: side.bytes, reclaimable: side.reclaimable },
        storage,
        prefixes: {
          [hypaVectorCachePrefix]: {
            totalSize: kvBytes(hypaVectorCachePrefix),
            count: kvCount(hypaVectorCachePrefix),
          },
        },
        kvRows,
        kvTotalBytes,
        orphan,
      })
      await output.update(stats)
      output.finish(stats)
    } catch (error) {
      output.fail(error)
    }
  })
  app.get('/api/database/stats/characters', authenticated, (req, res) => {
    if (!appDataStore.getState().initialized) {
      res.json({ characters: [], orphan: { count: 0, totalSize: 0 }, chatBytesNote: 'estimate' })
      return
    }
    const storedAssets = kvListWithSizes(STORED_ASSET_PREFIX)
    const countBytes = assetByteCounter(storedAssets)
    // Attribute shared media to the first character using it.
    const claimed = new Set()
    const characters = []
    for (const { character: cha, cardBytes, chatBytes } of appDataStore.listCharacterStorage()) {
      const imgBytes = countBytes(characterMedia(cha), claimed)
      characters.push({
        chaId: cha.chaId || '',
        name: cha.name || '',
        image: cha.image || '',
        trashed: !!cha.trashTime,
        cardBytes,
        imgBytes,
        chatBytes,
        totalBytes: cardBytes + imgBytes + chatBytes,
      })
    }
    const orphanAssets = findOrphanAssets(storedAssets, collectStoredAssetBasenames(appDataStore))
    characters.sort((a, b) => b.totalBytes - a.totalBytes)
    res.json({
      characters,
      orphan: {
        count: orphanAssets.length,
        totalSize: orphanAssets.reduce((sum, asset) => sum + asset.size, 0),
      },
      chatBytesNote: 'relational msgpack payload bytes',
      etag: appDataStore.getState().projectionEtag,
    })
  })
  app.get('/api/database/stats/modules', authenticated, (req, res) => {
    if (!appDataStore.getState().initialized) {
      res.json({ modules: [] })
      return
    }
    const countBytes = assetByteCounter(kvListWithSizes(STORED_ASSET_PREFIX))
    const modules = []
    for (const { module: m, bodyBytes } of appDataStore.listModuleStorage()) {
      if (!m) continue
      const assetBytes = countBytes(assetPaths(m.assets))
      modules.push({
        id: m.id || m.namespace || m.name || '',
        name: m.name || m.namespace || '',
        bodyBytes,
        assetBytes,
        totalBytes: bodyBytes + assetBytes,
      })
    }
    modules.sort((a, b) => b.totalBytes - a.totalBytes)
    res.json({ modules, etag: appDataStore.getState().projectionEtag })
  })
  app.post('/api/database/assets/purge-orphans', writable, async (req, res) => {
    const result = await queueStorageOperation(() => {
      // Decide from persisted bytes after queued writes land, not the dashboard estimate.
      if (!appDataStore.getState().initialized) return { error: 'No relational database' }
      const storedAssets = kvListWithSizes(STORED_ASSET_PREFIX)
      const pluginAssetReferences = collectPersistentPluginAssetBasenames(appDataStore.exportPluginStorage())
      if (
        storedAssets.length > 0 &&
        pluginAssetReferences.size === 0 &&
        collectStoredAssetBasenames(appDataStore, { assetsOnly: true }, pluginAssetReferences).size === 0
      ) {
        return { error: 'Reference scan produced no references — refusing to purge' }
      }
      const databaseReferences = collectStoredAssetBasenames(appDataStore, {}, pluginAssetReferences)
      const victims = findOrphanAssets(storedAssets, databaseReferences)
      withTransaction(sqliteDb, () => {
        for (const asset of victims) kvDel(asset.key)
      })
      const bytes = victims.reduce((sum, asset) => sum + asset.size, 0)
      if (victims.length > 0) {
        try {
          checkpointWal('TRUNCATE')
        } catch (error) {
          logger.warn('[PurgeOrphans] checkpoint failed:', error?.message || error)
        }
      }
      return { ok: true, deleted: victims.length, bytes, scanned: storedAssets.length }
    })
    if (result.error) return res.status(400).json(result)
    logger.info(`[PurgeOrphans] removed ${result.deleted}/${result.scanned} assets (${result.bytes} bytes)`)
    res.json(result)
  })
  app.post('/api/database/optimize', writable, async (req, res) => {
    const saveDir = getSaveDir()
    const preDbSize = databaseFilesSize()
    // VACUUMs run one at a time, so the largest file sets the free-space need.
    const requiredFreeBytes = estimateVacuumRequiredBytes(
      Math.max(statSafe(sqliteDb.location())?.size ?? 0, sideDatabaseUsage().largestLive),
    )
    const { free } = await diskFreeStat(saveDir)
    if (requiredFreeBytes > 0 && free != null && free < requiredFreeBytes) {
      return sendApiError(res, 507, codes.INSUFFICIENT_STORAGE, {
        required: requiredFreeBytes,
        free,
      })
    }
    const result = await queueStorageOperation(() => {
      const t0 = Date.now()
      // Drop orphaned chunks first so VACUUM compacts their pages in the same pass.
      let gcDeleted = 0
      try {
        gcDeleted = gcChunks()
      } catch (e) {
        logger.warn('[Optimize] chunk gc failed:', e?.message || e)
      }
      logCheckpointFailures('Optimize', checkpointDatabases(databaseFiles, 'TRUNCATE'))
      for (const { db, schema } of databaseFiles) vacuumDatabase(db, schema)
      // VACUUM streams the whole DB through the WAL, which stays inflated until truncated.
      logCheckpointFailures('Optimize', checkpointDatabases(databaseFiles, 'TRUNCATE'))
      const elapsed = Date.now() - t0
      const postDbSize = databaseFilesSize()
      return {
        ok: true,
        elapsedMs: elapsed,
        preDbSize,
        postDbSize,
        reclaimed: Math.max(0, preDbSize - postDbSize),
        chunksReclaimed: gcDeleted,
      }
    })
    res.json(result)
  })
  app.post('/api/database/wal-checkpoint', writable, async (req, res) => {
    const preWalSize = walFilesSize()
    const result = await queueStorageOperation(() => {
      const t0 = Date.now()
      const failures = logCheckpointFailures('WalCleanup', checkpointDatabases(databaseFiles, 'TRUNCATE'))
      const elapsed = Date.now() - t0
      const postWalSize = walFilesSize()
      return {
        ok: failures.length === 0,
        elapsedMs: elapsed,
        preWalSize,
        postWalSize,
        reclaimed: Math.max(0, preWalSize - postWalSize),
      }
    })
    if (!result.ok) return sendApiError(res, 503, codes.DATABASE_LOCKED)
    res.json(result)
  })
}

export { installMaintenanceRoutes }
