import { checkpointDatabases, vacuumDatabase, withTransaction } from '../sqlite.js';
import { db as sqliteDb, kvBytes, kvCount, reclaimableChunkBytes, kvListWithSizes, kvDel, checkpointWal, estimateVacuumRequiredBytes, gcChunks } from '../db.js';
import { categorizeSaveTree, measureDatabasePages, measureSaveTree } from '../storageUsage.js';
import { STORED_ASSET_PREFIX, findOrphanAssets, collectProtectedAssetBasenames, assetBasename as statsBasename, collectDatabaseAssetBasenames, collectPersistentPluginAssetBasenames } from '../assetReferences.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { logger } from '../logs/logs.js';
import { codes, sendApiError } from '../utils/apiErrors.js';
import { getSaveDir } from '../saveDir.js';
import { statSync } from 'node:fs';
import { createProgressiveJson } from '../utils/progressiveJson.js';

function installMaintenanceRoutes(app, {
    checkAuth,
    ensureCanonicalStorage,
    backupState,
    DEFAULT_BACKUPS_DIR,
    sumInlayFsBytes,
    appDataStore,
    BACKUP_FILENAME_REGEX,
    requireSyncClientId,
    queueStorageOperation,
    databaseFiles = [{ db: sqliteDb, schema: 'main' }],
}) {
    const HYPA_VECTOR_PREFIX = 'cache/hypa-vector/';
    // risuai.db is measured per table by measureDatabasePages instead.
    const sideDatabases = databaseFiles.filter(({ db }) => db !== sqliteDb);

    // Freelist pages stay in the file until VACUUM.
    function sideDatabaseUsage() {
        let bytes = 0, live = 0, reclaimable = 0;
        for (const { db, schema } of sideDatabases) {
            const pageSize = db.prepare(`PRAGMA ${schema}.page_size`).get().page_size;
            const pages = db.prepare(`PRAGMA ${schema}.page_count`).get().page_count;
            const free = db.prepare(`PRAGMA ${schema}.freelist_count`).get().freelist_count;
            bytes += pages * pageSize;
            reclaimable += free * pageSize;
            live = Math.max(live, (pages - free) * pageSize);
        }
        return { bytes, reclaimable, largestLive: live };
    }

    function logCheckpointFailures(label, failures) {
        for (const { location, error } of failures) {
            logger.warn(`[${label}] checkpoint failed for ${location}:`, error?.message || error);
        }
        return failures;
    }

    const databaseFilesSize = () => databaseFiles
        .reduce((sum, { db, schema }) => sum + (statSafe(db.location(schema))?.size ?? 0), 0);
    const walFilesSize = () => databaseFiles
        .reduce((sum, { db, schema }) => sum + (statSafe(`${db.location(schema)}-wal`)?.size ?? 0), 0);
    // revenant.db sits in a folder, so match by top-level save/ entry.
    const saveEntries = (saveDir, files) => [...new Set(files.map(({ db, schema }) =>
        path.relative(saveDir, db.location(schema)).split(path.sep)[0]))];

    // Mirrors the enumeration in /api/backup/server/save without writing anything.
    function estimateServerBackupSize(inlayFsBytes) {
        const projectionBytes = appDataStore.getState().initialized
            ? appDataStore.estimateProjectionBytes()
            : 0;
        return projectionBytes + kvBytes(STORED_ASSET_PREFIX) + kvBytes('inlay_meta/') + inlayFsBytes;
    }

    function statSafe(p) {
        try { return statSync(p); } catch { return null; }
    }

    async function diskFreeStat(dirPath) {
        try {
            const sf = await fs.statfs(dirPath);
            return { free: sf.bsize * sf.bavail, total: sf.bsize * sf.blocks };
        } catch { return { free: null, total: null }; }
    }

    // File backups are optional to the dashboard; an unreadable directory counts as empty.
    async function scanFileBackups(backupsDir) {
        const entries = await fs.readdir(backupsDir, { withFileTypes: true }).catch(() => []);
        const stats = await Promise.all(entries
            .filter(entry => entry.isFile() && BACKUP_FILENAME_REGEX.test(entry.name))
            .map(entry => fs.stat(path.join(backupsDir, entry.name)).catch(() => null)));
        const result = { count: 0, totalSize: 0, oldest: null, newest: null };
        for (const st of stats) {
            if (!st) continue;
            result.count++;
            result.totalSize += st.size;
            if (!result.oldest || st.mtimeMs < result.oldest) result.oldest = st.mtimeMs;
            if (!result.newest || st.mtimeMs > result.newest) result.newest = st.mtimeMs;
        }
        return result;
    }

    app.get('/api/db/stats', async (req, res) => {
        if (!await checkAuth(req, res)) return;
        const output = createProgressiveJson(req, res);
        try {
            await ensureCanonicalStorage();
            if (output.closed) return;
            const backupsDir = backupState.backupsDir;
            const saveDir = getSaveDir();
            const dbFilePath = sqliteDb.location();
            const files = {
                db: statSafe(dbFilePath)?.size ?? 0,
                // Manual WAL cleanup truncates every database file, so report their sum.
                wal: walFilesSize(),
                shm: statSafe(dbFilePath + '-shm')?.size ?? 0,
            };

            const disk = await diskFreeStat(saveDir);
            // Backups on another filesystem don't count toward save/'s disk usage.
            let backupDisk;
            if (backupsDir === DEFAULT_BACKUPS_DIR) {
                backupDisk = { ...disk, path: backupsDir, sameAsSaveDir: true };
            } else {
                const bDisk = await diskFreeStat(backupsDir);
                const backupStat = statSafe(backupsDir);
                const sameAsSaveDir = !!backupStat && statSafe(saveDir)?.dev === backupStat.dev;
                backupDisk = { ...bDisk, path: backupsDir, sameAsSaveDir };
            }
            const stats = { files, disk, backupDisk, etag: appDataStore.getState().projectionEtag };

            // The backup tab needs capacity first, then only the size estimate.
            if (req.query?.scope === 'backup') {
                if (!await output.update(stats)) return;
                const inlayFsBytes = await sumInlayFsBytes();
                Object.assign(stats, { estimatedBackupSize: estimateServerBackupSize(inlayFsBytes), inlayFsBytes });
                await output.update(stats);
                return output.finish(stats);
            }

            const storedAssets = kvListWithSizes(STORED_ASSET_PREFIX);
            const { kvRows, kvTotalBytes } = sqliteDb.prepare(
                'SELECT COUNT(*) AS kvRows, COALESCE(SUM(LENGTH(value)), 0) AS kvTotalBytes FROM kv',
            ).get();

            const orphan = { count: 0, totalSize: 0, available: false };
            const stripped = appDataStore.getState().initialized
                ? appDataStore.exportProjection({ includeMessages: false })
                : null;
            if (stripped && Array.isArray(stripped.characters)) {
                const victims = findOrphanAssets(
                    storedAssets,
                    collectProtectedAssetBasenames(stripped, appDataStore.exportPluginStorage()),
                );
                orphan.count = victims.length;
                orphan.totalSize = victims.reduce((sum, asset) => sum + asset.size, 0);
                orphan.available = true;
            }

            // Backups inside save/ are excluded here and counted once as their own row.
            const saveTree = categorizeSaveTree(await measureSaveTree(saveDir, { exclude: backupsDir }), {
                database: saveEntries(saveDir, [{ db: sqliteDb, schema: 'main' }]),
                logs: saveEntries(saveDir, sideDatabases),
            });
            const fileBackups = await scanFileBackups(backupsDir);
            if (output.closed) return;

            // Read SQLite page metrics without yielding; filesystem sizes were sampled above.
            const {
                page_size: pageSize,
                page_count: pageCount,
                freelist_count: freelistCount,
                journal_mode: journalMode,
                auto_vacuum: autoVacuum,
            } = sqliteDb.prepare(`
                SELECT * FROM pragma_page_size, pragma_page_count, pragma_freelist_count,
                    pragma_journal_mode, pragma_auto_vacuum
            `).get();
            const reclaimable = freelistCount * pageSize;
            const orphanChunkBytes = reclaimableChunkBytes();
            const storage = measureDatabasePages(sqliteDb);
            // Attribute unreferenced chunks to reclaimable space until gc removes them.
            const orphanShare = Math.min(orphanChunkBytes, storage.snapshots ?? 0);
            storage.snapshots = (storage.snapshots ?? 0) - orphanShare;
            storage.reclaimable = (storage.reclaimable ?? 0) + orphanShare;
            // Pages still in the WAL are already counted above, so only the excess is journal.
            storage.journal = Math.max(0, saveTree.database - pageCount * pageSize);
            storage.inlays = (storage.inlays ?? 0) + saveTree.inlays;
            const side = sideDatabaseUsage();
            // Free pages inside the log and Revenant files are reclaimable, not log data.
            storage.logs = Math.max(0, saveTree.logs - side.reclaimable);
            storage.reclaimable = (storage.reclaimable ?? 0) + side.reclaimable;
            storage.drive = saveTree.drive;
            storage.other = (storage.other ?? 0) + saveTree.other;
            if (backupDisk.sameAsSaveDir !== false) storage.fileBackups = fileBackups.totalSize;
            Object.assign(stats, {
                sqlite: { pageSize, pageCount, freelistCount, reclaimable, journalMode, autoVacuum },
                chunks: { orphanBytes: orphanChunkBytes },
                sideDatabases: { bytes: side.bytes, reclaimable: side.reclaimable },
                storage,
                prefixes: {
                    [HYPA_VECTOR_PREFIX]: { totalSize: kvBytes(HYPA_VECTOR_PREFIX), count: kvCount(HYPA_VECTOR_PREFIX) },
                },
                kvRows,
                kvTotalBytes,
                orphan,
            });
            await output.update(stats);
            output.finish(stats);
        } catch (error) { output.fail(error); }
    });

    app.get('/api/db/stats/characters', async (req, res) => {
        if (!await checkAuth(req, res)) return;
        await ensureCanonicalStorage();
        if (!appDataStore.getState().initialized) {
            res.json({ characters: [], orphan: { count: 0, totalSize: 0 }, chatBytesNote: 'estimate' });
            return;
        }
        const dbObj = appDataStore.exportProjection({ includeMessages: false });

        const assetSize = new Map();
        for (const it of kvListWithSizes('assets/')) {
            assetSize.set(statsBasename(it.key), it.size);
        }
        const claimed = new Set();
        const characters = [];
        const list = appDataStore.listCharacterStorage();
        for (const stored of list) {
            const cha = stored.character;
            if (!cha) continue;
            const refs = [];
            const collect = (v) => { if (v) refs.push(statsBasename(v)); };
            collect(cha.image);
            if (Array.isArray(cha.emotionImages)) for (const em of cha.emotionImages) collect(em?.[1]);
            if (Array.isArray(cha.additionalAssets)) for (const em of cha.additionalAssets) collect(em?.[1]);
            if (cha.vits?.files) for (const k of Object.keys(cha.vits.files)) collect(cha.vits.files[k]);
            if (Array.isArray(cha.ccAssets)) for (const a of cha.ccAssets) collect(a?.uri);

            // Same asset shared across characters is attributed to the first one we see — avoids double-counting.
            let imgBytes = 0;
            for (const bn of refs) {
                if (!bn || claimed.has(bn)) continue;
                const sz = assetSize.get(bn);
                if (sz != null) {
                    imgBytes += sz;
                    claimed.add(bn);
                }
            }
            const chatBytes = stored.chatBytes;
            const cardBytes = stored.cardBytes;

            characters.push({
                chaId: cha.chaId || '',
                name: cha.name || '',
                image: cha.image || '',
                trashed: !!cha.trashTime,
                cardBytes,
                imgBytes,
                chatBytes,
                totalBytes: cardBytes + imgBytes + chatBytes,
            });
        }

        const orphanAssets = findOrphanAssets(
            kvListWithSizes(STORED_ASSET_PREFIX),
            collectProtectedAssetBasenames(dbObj, appDataStore.exportPluginStorage()),
        );

        characters.sort((a, b) => b.totalBytes - a.totalBytes);
        res.json({
            characters,
            orphan: {
                count: orphanAssets.length,
                totalSize: orphanAssets.reduce((sum, asset) => sum + asset.size, 0),
            },
            chatBytesNote: 'relational msgpack payload bytes',
            etag: appDataStore.getState().projectionEtag,
        });
    });

    app.get('/api/db/stats/modules', async (req, res) => {
        if (!await checkAuth(req, res)) return;
        await ensureCanonicalStorage();
        if (!appDataStore.getState().initialized) {
            res.json({ modules: [] });
            return;
        }
        const list = appDataStore.listModuleStorage();

        const assetSize = new Map();
        for (const it of kvListWithSizes('assets/')) {
            assetSize.set(statsBasename(it.key), it.size);
        }

        const modules = [];
        for (const stored of list) {
            const m = stored.module;
            if (!m) continue;
            const bodyBytes = stored.bodyBytes;

            let assetBytes = 0;
            const seen = new Set();
            if (Array.isArray(m.assets)) {
                for (const a of m.assets) {
                    const bn = statsBasename(a?.[1]);
                    if (!bn || seen.has(bn)) continue;
                    seen.add(bn);
                    const sz = assetSize.get(bn);
                    if (sz != null) assetBytes += sz;
                }
            }

            modules.push({
                id: m.id || m.namespace || m.name || '',
                name: m.name || m.namespace || '',
                bodyBytes,
                assetBytes,
                totalBytes: bodyBytes + assetBytes,
            });
        }

        modules.sort((a, b) => b.totalBytes - a.totalBytes);
        res.json({ modules, etag: appDataStore.getState().projectionEtag });
    });

    app.post('/api/db/assets/purge-orphans', async (req, res) => {
        if (!await checkAuth(req, res)) return;
        if (!requireSyncClientId(req, res)) return;
        const result = await queueStorageOperation(async () => {
            // Decide from persisted bytes after queued writes land, not the dashboard estimate.
            if (!appDataStore.getState().initialized) {
                return { error: 'No relational database' };
            }
            const dbObj = appDataStore.exportProjection({ includeMessages: true });
            if (!dbObj || !Array.isArray(dbObj.characters)) {
                return { error: 'Database decode failed' };
            }

            const storedAssets = kvListWithSizes(STORED_ASSET_PREFIX);
            const explicitAssetReferences = collectDatabaseAssetBasenames(dbObj, { assetsOnly: true });
            const pluginAssetReferences = collectPersistentPluginAssetBasenames(appDataStore.exportPluginStorage());
            for (const basename of pluginAssetReferences) explicitAssetReferences.add(basename);
            if (explicitAssetReferences.size === 0 && storedAssets.length > 0) {
                return { error: 'Reference scan produced no references — refusing to purge' };
            }
            const databaseReferences = collectDatabaseAssetBasenames(dbObj);
            for (const basename of pluginAssetReferences) {
                databaseReferences.add(basename);
            }

            const victims = findOrphanAssets(storedAssets, databaseReferences);
            withTransaction(sqliteDb, () => {
                for (const asset of victims) kvDel(asset.key);
            });

            const bytes = victims.reduce((sum, asset) => sum + asset.size, 0);
            if (victims.length > 0) {
                try { checkpointWal('TRUNCATE'); }
                catch (error) { logger.warn('[PurgeOrphans] checkpoint failed:', error?.message || error); }
            }
            return { ok: true, deleted: victims.length, bytes, scanned: storedAssets.length };
        });

        if (result.error) return res.status(400).json(result);
        logger.info(`[PurgeOrphans] removed ${result.deleted}/${result.scanned} assets (${result.bytes} bytes)`);
        res.json(result);
    });

    app.post('/api/db/optimize', async (req, res) => {
        if (!await checkAuth(req, res)) return;
        if (!requireSyncClientId(req, res)) return;
        const saveDir = getSaveDir();
        const preDbSize = databaseFilesSize();
        // VACUUMs run one at a time, so the largest file sets the free-space need.
        const requiredFreeBytes = estimateVacuumRequiredBytes(Math.max(
            statSafe(sqliteDb.location())?.size ?? 0,
            sideDatabaseUsage().largestLive,
        ));

        const { free } = await diskFreeStat(saveDir);
        if (requiredFreeBytes > 0 && free != null && free < requiredFreeBytes) {
            return sendApiError(res, 507, codes.INSUFFICIENT_STORAGE, {
                required: requiredFreeBytes,
                free,
            });
        }

        const result = await queueStorageOperation(async () => {
            const t0 = Date.now();
            // Drop orphaned chunks first so VACUUM compacts their pages in the same pass.
            let gcDeleted = 0;
            try { gcDeleted = gcChunks(); } catch (e) { logger.warn('[Optimize] chunk gc failed:', e?.message || e); }
            logCheckpointFailures('Optimize', checkpointDatabases(databaseFiles, 'TRUNCATE'));
            for (const { db, schema } of databaseFiles) vacuumDatabase(db, schema);
            // VACUUM streams the whole DB through the WAL, which stays inflated until truncated.
            logCheckpointFailures('Optimize', checkpointDatabases(databaseFiles, 'TRUNCATE'));
            const elapsed = Date.now() - t0;
            const postDbSize = databaseFilesSize();
            return {
                ok: true,
                elapsedMs: elapsed,
                preDbSize,
                postDbSize,
                reclaimed: Math.max(0, preDbSize - postDbSize),
                chunksReclaimed: gcDeleted,
            };
        });
        res.json(result);
    });

    app.post('/api/db/wal-checkpoint', async (req, res) => {
        if (!await checkAuth(req, res)) return;
        if (!requireSyncClientId(req, res)) return;
        const preWalSize = walFilesSize();

        const result = await queueStorageOperation(async () => {
            const t0 = Date.now();
            const failures = logCheckpointFailures('WalCleanup', checkpointDatabases(databaseFiles, 'TRUNCATE'));
            const elapsed = Date.now() - t0;
            const postWalSize = walFilesSize();
            return {
                ok: failures.length === 0,
                elapsedMs: elapsed,
                preWalSize,
                postWalSize,
                reclaimed: Math.max(0, preWalSize - postWalSize),
            };
        });
        if (!result.ok) return sendApiError(res, 503, codes.DATABASE_LOCKED);
        res.json(result);
    });
}

export { installMaintenanceRoutes };
