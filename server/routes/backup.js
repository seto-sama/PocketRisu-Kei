import { db as sqliteDb, kvList, kvGet, kvSet, kvDelPrefix, checkpointWal, kvListWithSizes } from '../db.js';
import path from 'node:path';
import fs from 'node:fs/promises';
import { createReadStream, createWriteStream as createFsWriteStream } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { encode as encodeMessagePack } from 'msgpackr';
import { decodeRisuSave, encodeRisuSave } from '../utils/risuSave.js';
import { createBackupRestoreService, restoreMissingAssetsFromBackupFile } from '../dataRestore/index.js';
import { logger } from '../logs/logs.js';
import { buildSettingsBackupPlan } from '../settingsBackup.js';
import {
    exportPromptPresetSelection,
} from '../../shared/promptPresetSelection.mjs';
import {
    STORED_ASSET_PREFIX,
    collectDatabaseAssetBasenames,
    collectStoredAssetBasenames,
    collectPersistentPluginAssetBasenames,
    assetBasename as statsBasename,
} from '../assetReferences.js';
import { normalizeBackupNote, setBackupNote, readBackupNotes, getBackupNote, deleteBackupNote } from '../backupNotes.js';
import { codes as API_ERROR_CODES, createApiError, normalizeApiError, sendApiError } from '../utils/apiErrors.js';
import { createProgressiveJson } from '../utils/progressiveJson.js';
import { withExportColorSchemes } from '../utils/colorScheme.js';
import { watchUploadStall } from '../uploadStall.js';
import { getSaveDir } from '../saveDir.js';

// Once an NDJSON response has started, a failure can only travel as its final record.
function endStreamWithError(res, caught, fallbackMessage) {
    const error = normalizeApiError(caught);
    try {
        res.end(JSON.stringify({
            type: 'error',
            message: error?.message || fallbackMessage,
            ...(error?.code ? { code: error.code } : {}),
            ...(error?.details ? { details: error.details } : {}),
        }) + '\n');
    } catch {}
}

function installBackupRoutes(app, {
    snapshots,
    backupLocation,
    checkDownloadAuth,
    normalizeLegacyDatabaseProjection,
    bookmarkStore,
    appDataStore,
    savePath,
    inlayDir,
    prepareDatabaseExport,
    normalizeInlayExt,
    isSafeInlayId,
    ensureInlayDir,
    normalizeColdStorageStorageKey,
    normalizeColdStorageBackupBuffer,
    checkAuth,
    listInlayFiles,
    getInlaySidecarPath,
    isInlayCompressionRunning,
    requireSyncClientId,
    queueStorageOperation,
    broadcastDatabaseInvalidated,
    broadcastBookmarksInvalidated,
    syncTrashRetention,
}) {
    const { createBackupAndRotate } = snapshots;
    const { backupState, BACKUP_FILENAME_REGEX } = backupLocation;

    const BACKUP_IMPORT_MAX_BYTES = Number(process.env.RISU_BACKUP_IMPORT_MAX_BYTES ?? '0');

    const BACKUP_ENTRY_NAME_MAX_BYTES = 1024;

    const PLUGIN_STORAGE_BACKUP_NAMESPACES = Object.freeze(['localStorage', 'localForage']);
    // Older and upstream backups omit this marker so restore preserves local plugin state.
    const PLUGIN_STORAGE_BACKUP_MANIFEST = 'plugin-storage/_manifest';

    const BACKUP_DISK_HEADROOM = 2;

    // Request and socket timeouts are off during import, so a vanished client needs its own cutoff.
    const BACKUP_UPLOAD_STALL_MS = Number(process.env.RISU_BACKUP_UPLOAD_STALL_MS) || 2 * 60 * 1000;

    const BACKUP_NDJSON_HEARTBEAT_MS = Math.max(
        100,
        Number(process.env.BACKUP_NDJSON_HEARTBEAT_MS ?? '5000') || 5000,
    );

    let importInProgress = false;

    async function checkDiskSpace(requiredBytes) {
        try {
            const stats = await fs.statfs(getSaveDir());
            const availableBytes = stats.bavail * stats.bsize;
            return { ok: availableBytes >= requiredBytes, available: availableBytes };
        } catch {
            return { ok: true, available: -1 };
        }
    }

    function encodeBackupEntryHeader(name, size) {
        const encodedName = Buffer.from(name, 'utf-8');
        const header = Buffer.allocUnsafe(8 + encodedName.length);
        header.writeUInt32LE(encodedName.length, 0);
        encodedName.copy(header, 4);
        header.writeUInt32LE(size, 4 + encodedName.length);
        return header;
    }

    function createBackupProgressWriter(res) {
        const lastPercentByStage = new Map();
        return (progress) => {
            if (res.destroyed || res.writableEnded) throw new Error('Client disconnected during backup');
            if (progress.stage === 'compressing' || progress.stage === 'writing') {
                const percent = progress.totalBytes > 0
                    ? Math.floor(progress.bytes / progress.totalBytes * 100)
                    : 100;
                if (lastPercentByStage.get(progress.stage) === percent) return;
                lastPercentByStage.set(progress.stage, percent);
            }
            res.write(JSON.stringify({ type: 'progress', ...progress }) + '\n');
        };
    }

    async function* generateBackupEntries(plan, onProgress) {
        let bytes = 0;
        for (const entry of plan.entries) {
            const header = encodeBackupEntryHeader(entry.backupName, entry.size);
            yield header;
            bytes += header.length;
            const source = entry.kind === 'kv'
                ? [kvGet(entry.key)]
                : entry.kind === 'buffer'
                    ? [entry.buffer]
                    : createReadStream(entry.sourcePath);
            let entryBytes = 0;
            for await (const chunk of source) {
                if (!chunk) throw new Error(`Backup entry not found: ${entry.backupName}`);
                yield chunk;
                entryBytes += chunk.length;
                bytes += chunk.length;
                onProgress?.({ bytes, totalBytes: plan.totalBytes });
            }
            if (entryBytes !== entry.size) throw new Error(`Backup entry changed: ${entry.backupName}`);
        }
    }

    async function prepareImportedDatabaseProjection(raw, context) {
        const skippedSaveBlocks = [];
        const decoded = await decodeRisuSave(Buffer.from(raw), { skippedBlocks: skippedSaveBlocks });
        if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) {
            throw new TypeError('Imported database projection must be an object');
        }
        const { database, coldRestoreResult } = normalizeLegacyDatabaseProjection(decoded, context);

        return {
            coldStorageFailed: coldRestoreResult.characters.failed,
            pluginStorageColdFailed: coldRestoreResult.pluginStorage.failed,
            skippedSaveBlocks,
            install() {
                bookmarkStore.replaceDatabaseCompatibility(database);
                return appDataStore.replaceFromProjection(database, {
                    expectedRevision: appDataStore.getState().revision,
                });
            },
        };
    }

    function restoreResultBody({ assetsRestored, coldStorageFailed, pluginStorageColdFailed, skippedSaveBlocks }) {
        return { ok: true, assetsRestored, coldStorageFailed, pluginStorageColdFailed, skippedSaveBlocks };
    }

    function createPreReplacementSnapshot() {
        if (appDataStore.getState().initialized) createBackupAndRotate();
    }

    const {
        importBackupFromSource,
    } = createBackupRestoreService({
        savePath,
        inlayDir,
        sqliteDb,
        kvSet,
        kvDelPrefix,
        checkpointWal,
        createBackupAndRotate: createPreReplacementSnapshot,
        syncTrashRetention,
        prepareDatabaseProjection: prepareImportedDatabaseProjection,
        replacePluginStorage: (entries) => appDataStore.replacePluginStorage(entries),
        normalizeInlayExt,
        isSafeInlayId,
        ensureInlayDir,
        isInlayCompressionRunning,
        normalizeColdStorageStorageKey,
        normalizeColdStorageBackupBuffer,
        logger,
        maxEntryNameBytes: BACKUP_ENTRY_NAME_MAX_BYTES,
    });

    async function createSettingsBackupPlan(includeModuleAssets = true, includePluginStorage = true) {
        const snapshot = await queueStorageOperation(async () => {
            await prepareDatabaseExport();
            if (!appDataStore.getState().initialized) return null;
            return {
                database: appDataStore.exportProjection({ includeMessages: false }),
                assetRows: kvListWithSizes(STORED_ASSET_PREFIX),
                pluginStorage: includePluginStorage
                    ? Array.from(appDataStore.exportPluginStorage())
                    : [],
            };
        });
        if (!snapshot) return null;
        const plan = buildSettingsBackupPlan({
            ...snapshot,
            includeModuleAssets,
        });
        return {
            ...plan,
            pluginStorage: snapshot.pluginStorage,
        };
    }

    async function createPartialBackupPlan(includePluginStorage = true) {
        const snapshot = await getDatabaseExportSnapshot(includePluginStorage);
        const database = snapshot?.database;
        if (!database) return null;

        const imageDatabase = {
            customBackground: database.customBackground,
            userIcon: database.userIcon,
            characters: (database.characters ?? []).map((character) => ({
                image: character?.image,
                trashFolder: character?.trashFolder,
            })),
            personas: (database.personas ?? []).map((persona) => ({ icon: persona?.icon })),
            characterOrder: database.characterOrder,
            botPresets: (database.botPresets ?? []).map((preset) => ({ image: preset?.image })),
        };
        const referencedNames = collectDatabaseAssetBasenames(imageDatabase, { assetsOnly: true });
        for (const name of collectPersistentPluginAssetBasenames(snapshot.pluginStorage)) {
            referencedNames.add(name);
        }
        const pngNames = new Set(Array.from(referencedNames).filter((name) => name.endsWith('.png')));
        const assetRows = kvListWithSizes(STORED_ASSET_PREFIX);
        const includedAssets = assetRows.filter((asset) => pngNames.has(statsBasename(asset.key)));
        const includedNames = new Set(includedAssets.map((asset) => statsBasename(asset.key)));

        return {
            database,
            includedAssets,
            missingAssets: Array.from(pngNames).filter((name) => !includedNames.has(name)),
        };
    }

    async function getDatabaseExportSnapshot(includePluginStorage = false) {
        return queueStorageOperation(async () => {
            await prepareDatabaseExport();
            if (!appDataStore.getState().initialized) return null;
            const database = appDataStore.exportProjection({ includeMessages: true });
            bookmarkStore.projectDatabaseCompatibility(database);
            return {
                database,
                pluginStorage: includePluginStorage ? Array.from(appDataStore.exportPluginStorage()) : [],
            };
        });
    }

    function createPluginStorageBackupEntries(rows) {
        const entries = [{
            kind: 'buffer',
            backupName: PLUGIN_STORAGE_BACKUP_MANIFEST,
            sortKey: PLUGIN_STORAGE_BACKUP_MANIFEST,
            buffer: Buffer.from(JSON.stringify({
                version: 1,
                namespaces: PLUGIN_STORAGE_BACKUP_NAMESPACES,
            })),
        }];

        for (const row of rows) {
            const encodedKey = Buffer.from(row.key, 'utf-8').toString('base64url');
            const backupName = `plugin-storage/${row.namespace}/${encodedKey}`;
            if (Buffer.byteLength(backupName, 'utf-8') > BACKUP_ENTRY_NAME_MAX_BYTES) {
                throw new Error(`Plugin storage backup entry name too long: ${row.namespace}`);
            }
            const buffer = encodeMessagePack({
                value: Buffer.from(row.value),
                ...(typeof row.owner === 'string' ? { owner: row.owner } : {}),
            });
            entries.push({
                kind: 'buffer',
                backupName,
                sortKey: backupName,
                buffer,
            });
        }

        return entries.map((entry) => ({
            ...entry,
            size: entry.buffer.length,
        }));
    }

    async function encodePortableDatabase(database, onCompress) {
        return encodeRisuSave(
            withExportColorSchemes(exportPromptPresetSelection(database)),
            onCompress,
        );
    }

    app.get('/api/backup/export/settings-estimate', async (req, res) => {
        if (!await checkAuth(req, res)) return;
        const plan = await createSettingsBackupPlan();
        if (!plan) return sendApiError(res, 500, API_ERROR_CODES.DATABASE_NOT_FOUND);
        const encodedDatabase = await encodePortableDatabase(plan.database);
        const pluginStorageBytes = createPluginStorageBackupEntries(plan.pluginStorage)
            .reduce((sum, entry) => sum + entry.size, 0);
        res.json({ ...plan.breakdown, dbBytes: encodedDatabase.length, pluginStorageBytes });
    });

    const preparedExports = new Map();
    const PREPARED_EXPORT_TTL_MS = 60_000;
    const MAX_PREPARED_EXPORTS = 4;

    async function prepareBackupExport(options, onProgress) {
        // Upstream exports keep includedInSave only inside pluginCustomStorage.
        const target = options.target === 'upstream' ? 'upstream' : 'pocketrisu';
        const settingsOnly = options.mode === 'settings';
        const partialOnly = options.mode === 'partial';
        const includeModuleAssets = options.moduleAssets !== '0';
        onProgress?.({ stage: 'saving' });
        const settingsPlan = settingsOnly
            ? await createSettingsBackupPlan(includeModuleAssets, target !== 'upstream')
            : null;
        const partialPlan = partialOnly ? await createPartialBackupPlan(target !== 'upstream') : null;
        if ((settingsOnly && !settingsPlan) || (partialOnly && !partialPlan)) {
            throw createApiError(API_ERROR_CODES.DATABASE_NOT_FOUND, 500);
        }

        const fullSnapshot = !settingsPlan && !partialPlan
            ? await getDatabaseExportSnapshot(target !== 'upstream')
            : null;
        const database = settingsPlan?.database
            ?? partialPlan?.database
            ?? fullSnapshot?.database;
        if (!database) throw createApiError(API_ERROR_CODES.DATABASE_NOT_FOUND, 500);

        onProgress?.({ stage: 'preparing' });
        const skipInlay = settingsOnly || partialOnly || target === 'upstream';
        const inlayFiles = skipInlay ? [] : await listInlayFiles();
        const inlayEntries = await Promise.all(inlayFiles.map(async (entry) => {
            const stat = await fs.stat(entry.filePath);
            return {
                kind: 'file',
                sourcePath: entry.filePath,
                backupName: `inlay/${entry.id}.${entry.ext}`,
                sortKey: `inlay/${entry.id}`,
                size: stat.size,
            };
        }));
        const sidecarEntries = await Promise.all(inlayFiles.map(async (entry) => {
            const sidecarPath = getInlaySidecarPath(entry.id);
            try {
                const stat = await fs.stat(sidecarPath);
                return {
                    kind: 'sidecar',
                    sourcePath: sidecarPath,
                    backupName: `inlay_sidecar/${entry.id}`,
                    sortKey: `inlay_sidecar/${entry.id}`,
                    size: stat.size,
                };
            } catch {
                return null;
            }
        }));
        const pluginStorageEntries = target === 'upstream' || partialOnly
            ? []
            : createPluginStorageBackupEntries(
                settingsPlan?.pluginStorage ?? fullSnapshot?.pluginStorage,
            );
        const namespacedEntries = [
            ...(settingsPlan?.includedAssets ?? partialPlan?.includedAssets ?? kvListWithSizes(STORED_ASSET_PREFIX))
                .map((entry) => ({
                    kind: 'kv',
                    key: entry.key,
                    backupName: path.basename(entry.key),
                    sortKey: entry.key,
                    size: entry.size,
                })),
            ...pluginStorageEntries,
            ...inlayEntries,
            ...sidecarEntries.filter(Boolean),
        ].sort((a, b) => a.sortKey.localeCompare(b.sortKey));
        const databaseEntry = { kind: 'buffer', backupName: 'database.risudat', size: 0 };
        const entries = [...namespacedEntries, databaseEntry];
        const baseBytes = entries.reduce((sum, entry) => {
            return sum + 8 + Buffer.byteLength(entry.backupName, 'utf-8') + entry.size;
        }, 0);
        databaseEntry.buffer = await encodePortableDatabase(database, onProgress && ((bytes, totalBytes, compressedBytes) => {
            onProgress({ stage: 'compressing', bytes, totalBytes, backupBytes: baseBytes + compressedBytes });
        }));
        databaseEntry.size = databaseEntry.buffer.length;
        const totalBytes = baseBytes + databaseEntry.size;

        const filenameBase = settingsOnly ? 'risu-settings' : partialOnly ? 'risu-backup-partial' : 'risu-backup';
        const filenameSuffix = settingsOnly || partialOnly ? '' : target === 'upstream' ? '-upstream' : '';
        const plan = {
            entries, assetCount: namespacedEntries.length, totalBytes,
            missingAssets: partialPlan?.missingAssets ?? [],
            filename: `${filenameBase}-${Date.now()}${filenameSuffix}.bin`,
        };
        onProgress?.({ stage: 'ready', bytes: plan.totalBytes, totalBytes: plan.totalBytes });
        return plan;
    }

    function takePreparedExport(id) {
        const entry = preparedExports.get(id);
        if (!entry?.plan) throw createApiError(API_ERROR_CODES.BACKUP_NOT_FOUND, 404);
        clearTimeout(entry.timer);
        preparedExports.delete(id);
        return entry.plan;
    }

    app.post('/api/backup/export/prepare', async (req, res, next) => {
        if (!await checkAuth(req, res)) return;
        if (!requireSyncClientId(req, res)) return;
        if (preparedExports.size >= MAX_PREPARED_EXPORTS) {
            return res.status(429).json({ error: 'Too many prepared backup exports' });
        }
        const id = randomUUID();
        const entry = { plan: null, timer: null };
        preparedExports.set(id, entry);
        try {
            res.setHeader('content-type', 'application/x-ndjson');
            res.setHeader('cache-control', 'no-store, no-transform');
            res.setHeader('x-accel-buffering', 'no');
            res.flushHeaders();
            entry.plan = await prepareBackupExport(req.query, createBackupProgressWriter(res));
            if (res.destroyed) {
                preparedExports.delete(id);
                return;
            }
            // Discard the compressed DB if the browser never follows the download link.
            entry.timer = setTimeout(() => preparedExports.delete(id), PREPARED_EXPORT_TTL_MS);
            entry.timer.unref();
            const download = {
                url: `/api/backup/export?prepared=${id}`,
                missingAssets: entry.plan.missingAssets,
            };
            res.end(JSON.stringify({ type: 'done', ...download }) + '\n');
        } catch (error) {
            clearTimeout(entry.timer);
            preparedExports.delete(id);
            if (!res.headersSent) next(error);
            else if (!res.destroyed) endStreamWithError(res, error);
        }
    });

    app.get('/api/backup/export', async (req, res, next) => {
        if (!await checkDownloadAuth(req, res)) return;
        try {
            const plan = req.query.prepared
                ? takePreparedExport(req.query.prepared)
                : await prepareBackupExport(req.query);
            const { assetCount, totalBytes, filename } = plan;
            res.setHeader('content-type', 'application/octet-stream');
            res.setHeader('content-disposition', `attachment; filename="${filename}"`);
            res.setHeader('content-length', totalBytes);
            res.setHeader('x-risu-backup-assets', assetCount);
            res.flushHeaders();
            await pipeline(
                Readable.from(generateBackupEntries(plan), { objectMode: false }),
                res,
            );
        } catch (error) {
            if (!res.destroyed && !res.writableEnded) next(error);
        }
    });

    app.post('/api/backup/import/prepare', async (req, res) => {
        if (!await checkAuth(req, res)) { return; }
        if (!requireSyncClientId(req, res)) return;
        if (importInProgress) {
            return sendApiError(res, 409, API_ERROR_CODES.BACKUP_IMPORT_IN_PROGRESS);
        }

        const size = Number(req.body?.size ?? 0);
        if (BACKUP_IMPORT_MAX_BYTES > 0 && size > BACKUP_IMPORT_MAX_BYTES) {
            return sendApiError(
                res, 413, API_ERROR_CODES.BACKUP_TOO_LARGE,
                { maxBytes: BACKUP_IMPORT_MAX_BYTES },
            );
        }

        if (size > 0) {
            const disk = await checkDiskSpace(size * BACKUP_DISK_HEADROOM);
            if (!disk.ok) {
                return sendApiError(res, 507, API_ERROR_CODES.INSUFFICIENT_STORAGE, {
                    available: disk.available,
                    required: size * BACKUP_DISK_HEADROOM,
                });
            }
        }

        res.json({ ok: true });
    });

    app.post('/api/backup/import', async (req, res, next) => {
        if(!await checkAuth(req, res)){ return; }
        if (!requireSyncClientId(req, res)) return;

        if (importInProgress) {
            return sendApiError(res, 409, API_ERROR_CODES.BACKUP_IMPORT_IN_PROGRESS);
        }
        importInProgress = true;

        const httpServer = req.socket.server;
        const prevRequestTimeout = httpServer?.requestTimeout;
        req.socket.setTimeout(0);
        req.socket.setKeepAlive(true);
        if (httpServer) httpServer.requestTimeout = 0;

        // Stream NDJSON so a reverse proxy does not time out into a 502 during post-upload work.
        const wantsNdjson = String(req.headers['accept'] ?? '').includes('application/x-ndjson');
        let heartbeatTimer = null;
        const stall = watchUploadStall(req, BACKUP_UPLOAD_STALL_MS);

        try {
            const contentType = String(req.headers['content-type'] ?? '');
            if (contentType && !contentType.includes('application/x-risu-backup') && !contentType.includes('application/octet-stream')) {
                res.status(415).json({ error: 'Unsupported backup content-type' });
                return;
            }

            const contentLength = Number(req.headers['content-length'] ?? '0');
            if (BACKUP_IMPORT_MAX_BYTES > 0 && Number.isFinite(contentLength) && contentLength > BACKUP_IMPORT_MAX_BYTES) {
                return sendApiError(
                    res, 413, API_ERROR_CODES.BACKUP_TOO_LARGE,
                    { maxBytes: BACKUP_IMPORT_MAX_BYTES },
                );
            }

            if (wantsNdjson) {
                res.setHeader('content-type', 'application/x-ndjson');
                res.setHeader('cache-control', 'no-cache, no-transform');
                res.setHeader('x-accel-buffering', 'no');
                res.flushHeaders();

                // Keepalive for silent phases (commit, inlay swap, cold storage migration).
                heartbeatTimer = setInterval(() => {
                    if (!res.writableEnded) res.write('{"type":"heartbeat"}\n');
                }, BACKUP_NDJSON_HEARTBEAT_MS);

                let lastProgressWrite = 0;
                const totalBytes = Number.isFinite(contentLength) ? contentLength : 0;
                const result = await queueStorageOperation(() => importBackupFromSource(req, {
                    maxBytes: BACKUP_IMPORT_MAX_BYTES,
                    totalBytes,
                    onProgress: (received, total) => {
                        const now = Date.now();
                        if (now - lastProgressWrite < 200) return;
                        lastProgressWrite = now;
                        res.write(JSON.stringify({ type: 'progress', bytes: received, totalBytes: total }) + '\n');
                    },
                }));
                broadcastDatabaseInvalidated(req, { allChats: true });
                broadcastBookmarksInvalidated(req);
                res.write(JSON.stringify({ type: 'done', ...restoreResultBody(result) }) + '\n');
                res.end();
            } else {
                const result = await queueStorageOperation(() => importBackupFromSource(req, {
                    maxBytes: BACKUP_IMPORT_MAX_BYTES,
                }));
                broadcastDatabaseInvalidated(req, { allChats: true });
                broadcastBookmarksInvalidated(req);
                res.json(restoreResultBody(result));
            }
        } catch (error) {
            if (wantsNdjson && res.headersSent) endStreamWithError(res, error, 'backup import failed');
            else next(error);
        } finally {
            stall.stop();
            if (heartbeatTimer) clearInterval(heartbeatTimer);
            importInProgress = false;
            if (httpServer && prevRequestTimeout !== undefined) {
                httpServer.requestTimeout = prevRequestTimeout;
            }
        }
    });

    app.post('/api/backup/server/save', async (req, res, next) => {
        if (!await checkAuth(req, res)) { return; }
        if (!requireSyncClientId(req, res)) return;

        res.setHeader('content-type', 'application/x-ndjson');
        res.setHeader('cache-control', 'no-store, no-transform');
        res.setHeader('x-accel-buffering', 'no');
        res.flushHeaders();

        let closed = !!res.destroyed;
        let writeStream;
        let pipelineActive = false;
        let tmpPath;
        let writeComplete = false;
        const onResponseClose = () => {
            closed = true;
            if (pipelineActive && writeStream && !writeStream.destroyed) {
                writeStream.destroy(new Error('Client disconnected during backup save'));
            }
        };
        res.once('close', onResponseClose);

        const writeProgress = createBackupProgressWriter(res);
        try {
            const plan = await prepareBackupExport({}, writeProgress);
            if (closed || res.destroyed) return;

            const estimate = plan.totalBytes;
            const required = Math.ceil(estimate * 1.05);
            let free;
            try {
                const stats = await fs.statfs(backupState.backupsDir);
                free = stats.bsize * stats.bavail;
            } catch (error) {
                console.warn('[Backup] pre-flight disk check failed:', error?.message || error);
            }
            if (estimate > 0 && free !== undefined && free < required) {
                throw createApiError(API_ERROR_CODES.INSUFFICIENT_STORAGE, 507, { required, free });
            }
            if (closed || res.destroyed) return;

            const { filename, missingAssets } = plan;
            const finalPath = path.join(backupState.backupsDir, filename);
            tmpPath = finalPath + '.tmp';
            writeStream = createFsWriteStream(tmpPath);
            pipelineActive = true;
            try {
                await pipeline(
                    Readable.from(generateBackupEntries(plan, (progress) => {
                        writeProgress({ stage: 'writing', ...progress });
                    }), { objectMode: false }),
                    writeStream,
                );
            } finally {
                pipelineActive = false;
            }

            if (closed || res.destroyed) throw new Error('Client disconnected during backup save');
            await fs.rename(tmpPath, finalPath);
            writeComplete = true;

            const stat = await fs.stat(finalPath);
            const note = normalizeBackupNote(req.body?.note);
            if (note) setBackupNote(backupState.backupsDir, 'server', filename, note);
            console.log(`[Server Backup] Saved: ${filename} (${(stat.size / 1024 / 1024).toFixed(1)} MB)`);
            if (!closed && !res.destroyed) {
                res.write(JSON.stringify({
                    type: 'done', ok: true, filename, size: stat.size, note, missingAssets,
                }) + '\n');
                res.end();
            }
        } catch (error) {
            if (tmpPath && !writeComplete) await fs.unlink(tmpPath).catch(() => {});
            if (!res.headersSent) {
                next(error);
            } else if (!closed && !res.destroyed && !res.writableEnded) {
                endStreamWithError(res, error);
            }
        } finally {
            res.removeListener('close', onResponseClose);
        }
    });

    app.get('/api/backup/server/list', async (req, res) => {
        if (!await checkAuth(req, res)) return;
        const output = createProgressiveJson(req, res);
        try {
            const files = await fs.readdir(backupState.backupsDir, { withFileTypes: true }).catch(error => {
                if (error.code === 'ENOENT') return [];
                throw error;
            });
            const names = files.filter(entry => entry.isFile() && BACKUP_FILENAME_REGEX.test(entry.name))
                .map(entry => entry.name).sort((a, b) => Number(b.match(/\d+/)[0]) - Number(a.match(/\d+/)[0]));
            const notes = readBackupNotes(backupState.backupsDir);
            const backups = [];
            for (const filename of names) {
                const stat = await fs.stat(path.join(backupState.backupsDir, filename)).catch(error => {
                    if (error.code === 'ENOENT') return null;
                    throw error;
                });
                if (!stat) continue;
                const entry = { filename, size: stat.size, createdAt: Number(filename.match(/\d+/)[0]),
                    note: getBackupNote(notes, 'server', filename) };
                backups.push(entry);
                if (!await output.update({ backups: [entry] })) return;
            }
            output.finish({ backups });
        } catch (error) { output.fail(error); }
    });

    app.patch('/api/backup/server/:filename', async (req, res) => {
        if (!await checkAuth(req, res)) return;
        if (!requireSyncClientId(req, res)) return;
        if (typeof req.body?.note !== 'string') return res.status(400).json({ error: 'A note is required' });
        const { filename } = req.params;
        if (!BACKUP_FILENAME_REGEX.test(filename)) return sendApiError(res, 400, API_ERROR_CODES.INVALID_BACKUP_FILENAME);
        try { await fs.access(path.join(backupState.backupsDir, filename)); }
        catch { return sendApiError(res, 404, API_ERROR_CODES.BACKUP_NOT_FOUND); }
        res.json({ note: setBackupNote(backupState.backupsDir, 'server', filename, req.body?.note) });
    });

    app.post('/api/backup/server/restore', async (req, res, next) => {
        if (!await checkAuth(req, res)) { return; }
        if (!requireSyncClientId(req, res)) return;

        if (importInProgress) {
            return sendApiError(res, 409, API_ERROR_CODES.BACKUP_IMPORT_IN_PROGRESS);
        }
        importInProgress = true;

        try {
            const filename = req.body?.filename;
            if (!filename || !BACKUP_FILENAME_REGEX.test(filename)) {
                sendApiError(res, 400, API_ERROR_CODES.INVALID_BACKUP_FILENAME);
                return;
            }
            const filePath = path.join(backupState.backupsDir, filename);
            let fileStat;
            try {
                fileStat = await fs.stat(filePath);
            } catch {
                return sendApiError(res, 404, API_ERROR_CODES.BACKUP_NOT_FOUND);
            }

            const disk = await checkDiskSpace(fileStat.size * BACKUP_DISK_HEADROOM);
            if (!disk.ok) {
                return sendApiError(res, 507, API_ERROR_CODES.INSUFFICIENT_STORAGE, {
                    available: disk.available,
                    required: fileStat.size * BACKUP_DISK_HEADROOM,
                });
            }

            res.setHeader('content-type', 'application/x-ndjson');
            res.flushHeaders();

            let lastProgressWrite = 0;
            const stream = createReadStream(filePath, { highWaterMark: 256 * 1024 });
            const result = await queueStorageOperation(() => importBackupFromSource(stream, {
                totalBytes: fileStat.size,
                onProgress: (received, total) => {
                    const now = Date.now();
                    if (now - lastProgressWrite < 200) return;
                    lastProgressWrite = now;
                    res.write(JSON.stringify({ type: 'progress', bytes: received, totalBytes: total }) + '\n');
                },
            }));
            broadcastDatabaseInvalidated(req, { allChats: true });
            broadcastBookmarksInvalidated(req);
            res.write(JSON.stringify({ type: 'done', ...restoreResultBody(result) }) + '\n');
            res.end();
        } catch (error) {
            if (!res.headersSent) next(error);
            else endStreamWithError(res, error);
        } finally {
            importInProgress = false;
        }
    });

    app.post('/api/backup/server/restore-assets', async (req, res, next) => {
        if (!await checkAuth(req, res)) { return; }
        if (!requireSyncClientId(req, res)) return;

        if (importInProgress) {
            return sendApiError(res, 409, API_ERROR_CODES.BACKUP_IMPORT_IN_PROGRESS);
        }
        importInProgress = true;

        try {
            const filename = req.body?.filename;
            if (!filename || !BACKUP_FILENAME_REGEX.test(filename)) {
                sendApiError(res, 400, API_ERROR_CODES.INVALID_BACKUP_FILENAME);
                return;
            }
            const filePath = path.join(backupState.backupsDir, filename);
            try {
                await fs.access(filePath);
            } catch {
                return sendApiError(res, 404, API_ERROR_CODES.BACKUP_NOT_FOUND);
            }

            if (!appDataStore.getState().initialized) {
                sendApiError(res, 409, API_ERROR_CODES.DATABASE_NOT_FOUND);
                return;
            }
            const referencedBasenames = collectStoredAssetBasenames(appDataStore, { assetsOnly: true });
            for (const basename of collectPersistentPluginAssetBasenames(appDataStore.exportPluginStorage())) {
                referencedBasenames.add(basename);
            }
            const currentBasenames = new Set(
                kvList('assets/').map((key) => statsBasename(key)),
            );
            const missingBasenames = new Set(
                Array.from(referencedBasenames).filter((name) => !currentBasenames.has(name)),
            );

            res.setHeader('content-type', 'application/x-ndjson');
            res.flushHeaders();

            let lastProgressWrite = 0;
            const result = await restoreMissingAssetsFromBackupFile({
                db: sqliteDb,
                filePath,
                missingBasenames,
                maxEntryNameBytes: BACKUP_ENTRY_NAME_MAX_BYTES,
                onProgress: (bytes, totalBytes) => {
                    const now = Date.now();
                    if (now - lastProgressWrite < 200 && bytes < totalBytes) return;
                    lastProgressWrite = now;
                    res.write(JSON.stringify({ type: 'progress', bytes, totalBytes }) + '\n');
                },
                beforeRestore: async (restoreBytes) => {
                    const required = restoreBytes * BACKUP_DISK_HEADROOM;
                    const disk = await checkDiskSpace(required);
                    if (!disk.ok) {
                        throw createApiError(
                            API_ERROR_CODES.INSUFFICIENT_STORAGE,
                            507,
                            { available: disk.available, required },
                        );
                    }
                },
            });

            res.write(JSON.stringify({
                type: 'done',
                ok: true,
                referencedAssets: referencedBasenames.size,
                missingAssets: missingBasenames.size,
                ...result,
            }) + '\n');
            res.end();
        } catch (error) {
            if (!res.headersSent) next(error);
            else endStreamWithError(res, error);
        } finally {
            importInProgress = false;
        }
    });

    app.delete('/api/backup/server/:filename', async (req, res) => {
        if (!await checkAuth(req, res)) { return; }
        if (!requireSyncClientId(req, res)) return;
        const filename = req.params.filename;
        if (!BACKUP_FILENAME_REGEX.test(filename)) {
            sendApiError(res, 400, API_ERROR_CODES.INVALID_BACKUP_FILENAME);
            return;
        }
        const filePath = path.join(backupState.backupsDir, filename);
        try {
            await fs.unlink(filePath);
        } catch (err) {
            if (err.code === 'ENOENT') {
                return sendApiError(res, 404, API_ERROR_CODES.BACKUP_NOT_FOUND);
            }
            throw err;
        }
        deleteBackupNote(backupState.backupsDir, 'server', filename);
        res.json({ ok: true });
    });

    app.get('/api/backup/server/download/:filename', async (req, res, next) => {
        if (!await checkDownloadAuth(req, res)) { return; }
        const filename = req.params.filename;
        if (!BACKUP_FILENAME_REGEX.test(filename)) {
            sendApiError(res, 400, API_ERROR_CODES.INVALID_BACKUP_FILENAME);
            return;
        }
        const filePath = path.join(backupState.backupsDir, filename);
        let stat;
        try {
            stat = await fs.stat(filePath);
        } catch {
            return sendApiError(res, 404, API_ERROR_CODES.BACKUP_NOT_FOUND);
        }
        res.setHeader('content-type', 'application/octet-stream');
        res.setHeader('content-disposition', `attachment; filename="${filename}"`);
        res.setHeader('content-length', stat.size);
        const stream = createReadStream(filePath);
        res.once('close', () => stream.destroy());
        stream.once('error', error => {
            if (res.headersSent) res.destroy(error);
            else {
                res.removeHeader('Content-Length');
                res.removeHeader('Content-Disposition');
                next(error);
            }
        });
        stream.pipe(res);
    });

}

export { installBackupRoutes };
