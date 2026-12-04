import { withTransaction } from '../sqlite.js';
import { db as sqliteDb, kvBytes, kvCount, reclaimableChunkBytes, kvListWithSizes, kvDel, checkpointWal, estimateVacuumRequiredBytes, gcChunks, vacuumDatabase } from '../db.js';
import { categorizeSaveTree, measureDatabasePages, measureSaveTree } from '../storageUsage.js';
import { STORED_ASSET_PREFIX, findOrphanAssets, collectProtectedAssetBasenames, assetBasename as statsBasename, collectDatabaseAssetBasenames, collectPersistentPluginAssetBasenames } from '../assetReferences.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { logger } from '../logs/logs.js';
import { codes, sendApiError } from '../utils/apiErrors.js';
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
}) {
    const HYPA_VECTOR_PREFIX = 'cache/hypa-vector/';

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
            const saveDir = path.join(process.cwd(), 'save');
            const dbFilePath = path.join(saveDir, 'risuai.db');
            const files = {
                db: statSafe(dbFilePath)?.size ?? 0,
                wal: statSafe(dbFilePath + '-wal')?.size ?? 0,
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
            const saveTree = categorizeSaveTree(await measureSaveTree(saveDir, { exclude: backupsDir }));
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
            // Attribute unreferenced chunks to reclaimable space until Optimize removes them.
            const orphanShare = Math.min(orphanChunkBytes, storage.snapshots ?? 0);
            storage.snapshots = (storage.snapshots ?? 0) - orphanShare;
            storage.reclaimable = (storage.reclaimable ?? 0) + orphanShare;
            // Pages still in the WAL are already counted above, so only the excess is journal.
            storage.journal = Math.max(0, saveTree.database - pageCount * pageSize);
            storage.inlays = (storage.inlays ?? 0) + saveTree.inlays;
            storage.logs = saveTree.logs;
            storage.drive = saveTree.drive;
            storage.other = (storage.other ?? 0) + saveTree.other;
            if (backupDisk.sameAsSaveDir !== false) storage.fileBackups = fileBackups.totalSize;
            Object.assign(stats, {
                sqlite: { pageSize, pageCount, freelistCount, reclaimable, journalMode, autoVacuum },
                chunks: { orphanBytes: orphanChunkBytes },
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
            // Decide from persisted bytes after queued writes land; the
            // dashboard's in-memory estimate is informational only.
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
        const saveDir = path.join(process.cwd(), 'save');
        const dbFilePath = path.join(saveDir, 'risuai.db');
        const preDbSize = statSafe(dbFilePath)?.size ?? 0;
        const requiredFreeBytes = estimateVacuumRequiredBytes(preDbSize);

        const { free } = await diskFreeStat(saveDir);
        if (requiredFreeBytes > 0 && free != null && free < requiredFreeBytes) {
            return sendApiError(res, 507, codes.INSUFFICIENT_STORAGE, {
                required: requiredFreeBytes,
                free,
            });
        }

        const result = await queueStorageOperation(async () => {
            const t0 = Date.now();
            // Reclaim chunks orphaned by edits/snapshot rotation before VACUUM, so
            // their pages get compacted in the same pass. Serialized with saves by
            // the surrounding queueStorageOperation.
            let gcDeleted = 0;
            try { gcDeleted = gcChunks(); } catch (e) { logger.warn('[Optimize] chunk gc failed:', e?.message || e); }
            try { checkpointWal('TRUNCATE'); } catch (e) { logger.warn('[Optimize] checkpoint failed:', e?.message || e); }
            vacuumDatabase();
            // VACUUM streams the whole DB through the WAL; without this checkpoint the
            // -wal file stays inflated until the next 5-min background TRUNCATE.
            try { checkpointWal('TRUNCATE'); } catch (e) { logger.warn('[Optimize] post-VACUUM checkpoint failed:', e?.message || e); }
            const elapsed = Date.now() - t0;
            const postDbSize = statSafe(dbFilePath)?.size ?? 0;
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
        const saveDir = path.join(process.cwd(), 'save');
        const walFilePath = path.join(saveDir, 'risuai.db-wal');
        const preWalSize = statSafe(walFilePath)?.size ?? 0;

        const result = await queueStorageOperation(async () => {
            const t0 = Date.now();
            checkpointWal('TRUNCATE');
            const elapsed = Date.now() - t0;
            const postWalSize = statSafe(walFilePath)?.size ?? 0;
            return {
                ok: true,
                elapsedMs: elapsed,
                preWalSize,
                postWalSize,
                reclaimed: Math.max(0, preWalSize - postWalSize),
            };
        });
        res.json(result);
    });
}

export { installMaintenanceRoutes };
