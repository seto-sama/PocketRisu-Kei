import { withTransaction } from '../../sqlite.js';
import { installAssetBatchRoutes } from './batch.js';
import { binaryBodyParser } from '../../utils/binaryHttp.js';

import { logger } from '../../logs/logs.js';
import { encodeRisuSaveLegacy, decodeRisuSave } from '../../utils/risuSave.js';
import { kvSet, kvGetUpdatedAt, kvGet, kvDel, kvList, kvSearchJson, kvCount, kvBytes, db as sqliteDb } from '../../db.js';
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHiddenInlayFilter, filterHiddenFolders, mergeHiddenFolders } from '../../privacyGuardFilter.js';
import { restoreGenerationOwnedMetadata } from '../../revenant/generationInputMetadata.js';
import { codes, sendApiError } from '../../utils/apiErrors.js';
import { getMimeFromExt, resolveAssetPayload } from '../../utils/mime.js';

function installAssetRoutes(app, {
    queueStorageOperation,
    bookmarkStore,
    appDataStore,
    inlayService,
    sessionAuthMiddleware,
    checkAuth,
    ensureCanonicalStorage,
    MISSING_DATABASE_ETAG,
    isPrivacyGuardActive,
    computeBufferEtag,
    requireSyncClientId,
    computeDatabaseEtagFromObject,
    normalizeLegacyDatabaseProjection,
    syncTrashRetention,
    createBackupAndRotate,
    broadcastDatabaseInvalidated,
}) {
    const {
        deleteInlayFile,
        decodeInlayAsset,
        getInlaySidecarPath,
        readInlayInfoPayload,
        readInlayAssetPayload,
        getInlayFileInfo,
        ensureThumbnail,
        listInlayFiles,
        normalizeInlayExt,
        writeInlayFile,
        writeInlaySidecar,
    } = inlayService;

    installAssetBatchRoutes(app, {
        checkAuth, requireSyncClientId, readInlayInfoPayload, kvGet, kvSet, queueStorageOperation,
        transaction: fn => withTransaction(sqliteDb, fn),
    });

    const hexRegex = /^[0-9a-fA-F]+$/;

    function isHex(str) {
        return hexRegex.test(str.toUpperCase().trim());
    }

    function parseSingleByteRange(rangeHeader, size) {
        if (typeof rangeHeader !== 'string' || !rangeHeader.startsWith('bytes=')) return null
        if (!Number.isSafeInteger(size) || size <= 0) return false

        const spec = rangeHeader.slice('bytes='.length).trim()
        if (!spec || spec.includes(',')) return false

        const separator = spec.indexOf('-')
        if (separator === -1) return false

        const startText = spec.slice(0, separator).trim()
        const endText = spec.slice(separator + 1).trim()
        if (!startText && !endText) return false

        if (!startText) {
            const suffixLength = Number(endText)
            if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return false
            return {
                start: Math.max(size - suffixLength, 0),
                end: size - 1,
            }
        }

        const start = Number(startText)
        const requestedEnd = endText ? Number(endText) : size - 1
        if (
            !Number.isSafeInteger(start) ||
            !Number.isSafeInteger(requestedEnd) ||
            start < 0 ||
            start >= size ||
            requestedEnd < start
        ) return false

        return {
            start,
            end: Math.min(requestedEnd, size - 1),
        }
    }

    function pipeFileResponse(res, filePath, options) {
        const stream = createReadStream(filePath, options)
        res.once('close', () => stream.destroy())
        stream.on('error', (error) => {
            if (res.headersSent) res.destroy(error)
            else {
                res.removeHeader('Content-Length')
                res.removeHeader('Content-Range')
                res.removeHeader('Content-Disposition')
                res.status(500).end()
            }
        })
        return stream.pipe(res)
    }

    app.get('/api/asset/:hexKey', sessionAuthMiddleware, async (req, res) => {
        try {
            const key = Buffer.from(req.params.hexKey, 'hex').toString('utf-8')
            const download = req.query.download === '1'
            const filename = typeof req.query.filename === 'string' ? req.query.filename : ''

            if (key.startsWith('inlay/')) {
                const id = key.slice('inlay/'.length)
                const file = await getInlayFileInfo(id)
                if (file) {
                    if (download) res.attachment(filename || `${id}.${file.ext}`)
                    const etag = `"${Math.floor(file.mtimeMs)}"`
                    const cacheHeaders = {
                        'Content-Type': getMimeFromExt(file.ext),
                        'Cache-Control': 'public, max-age=31536000, immutable',
                        'ETag': etag,
                        'Accept-Ranges': 'bytes',
                    }
                    const rangeHeader = req.headers.range
                    if (!rangeHeader && req.headers['if-none-match'] === etag) {
                        return res.status(304).set(cacheHeaders).end()
                    }

                    const shouldUseRange = rangeHeader && (
                        !req.headers['if-range'] || req.headers['if-range'] === etag
                    )
                    const range = shouldUseRange
                        ? parseSingleByteRange(rangeHeader, file.size)
                        : null
                    if (range === false) {
                        return res.status(416).set({
                            ...cacheHeaders,
                            'Content-Range': `bytes */${file.size}`,
                        }).end()
                    }
                    if (range) {
                        res.status(206).set({
                            ...cacheHeaders,
                            'Content-Range': `bytes ${range.start}-${range.end}/${file.size}`,
                            'Content-Length': String(range.end - range.start + 1),
                        })
                        if (req.method === 'HEAD') return res.end()
                        return pipeFileResponse(res, file.filePath, {
                            start: range.start,
                            end: range.end,
                        })
                    }

                    res.set({
                        ...cacheHeaders,
                        'Content-Length': String(file.size),
                    })
                    if (req.method === 'HEAD') return res.end()
                    return pipeFileResponse(res, file.filePath)
                }
                return res.status(404).set('Cache-Control', 'no-store').end()
            }

            const thumbnailAsset = key.startsWith('inlay_thumb/')
                ? { id: key.slice('inlay_thumb/'.length), type: 'image' }
                : key.startsWith('inlay_video_thumb/')
                    ? { id: key.slice('inlay_video_thumb/'.length), type: 'video' }
                    : null
            if (thumbnailAsset) {
                const thumbnail = await ensureThumbnail(thumbnailAsset.id, thumbnailAsset.type)
                if (!thumbnail) return res.status(404).set('Cache-Control', 'no-store').end()
                if (download) res.attachment(filename || `${thumbnailAsset.id}.webp`)

                const isVideo = thumbnailAsset.type === 'video'
                const etagPrefix = isVideo ? 'video-thumb' : 'thumb'
                const cacheHeaders = {
                    'Content-Type': 'image/webp',
                    'Cache-Control': isVideo
                        ? 'public, max-age=86400'
                        : 'public, max-age=31536000, immutable',
                    'ETag': `"${etagPrefix}-${Math.floor(thumbnail.stat.mtimeMs)}"`,
                    'Content-Length': String(thumbnail.stat.size),
                }
                if (req.headers['if-none-match'] === cacheHeaders.ETag) {
                    return res.status(304).set(cacheHeaders).end()
                }
                res.set(cacheHeaders)
                if (req.method === 'HEAD') return res.end()
                return pipeFileResponse(res, thumbnail.filePath)
            }

            const updatedAt = kvGetUpdatedAt(key)
            if (updatedAt === null) return res.status(404).set('Cache-Control', 'no-store').end()

            const etag = `"${updatedAt}"`
            if (req.headers['if-none-match'] === etag) {
                return res.status(304).set('Cache-Control', 'public, max-age=31536000, immutable').end()
            }

            const data = kvGet(key)
            if (!data) return res.status(404).set('Cache-Control', 'no-store').end()

            const { binary, contentType } = resolveAssetPayload(key, data)
            if (download) res.attachment(filename || key.split('/').pop())
            res.set({
                'Content-Type': contentType,
                'Cache-Control': 'public, max-age=31536000, immutable',
                'ETag': etag,
            })
            res.send(binary)
        } catch (error) {
            logger.error('[Asset] Failed to serve asset:', error);
            res.status(500).end()
        }
    })

    function headerAssetKey(req, res) {
        const filePath = req.headers['file-path'];
        if (!filePath || !isHex(filePath)) {
            sendApiError(res, 400, codes.INVALID_FILE_PATH);
            return null;
        }
        return Buffer.from(filePath, 'hex').toString('utf-8');
    }

    function exportCompatibilityDatabase() {
        const database = appDataStore.exportProjection({ includeMessages: true });
        bookmarkStore.projectDatabaseCompatibility(database);
        return database;
    }

    function visibleDatabase(database) {
        return isPrivacyGuardActive() ? filterHiddenFolders(database) : database;
    }

    app.get('/api/plugin-storage/startup-stats', async (req, res) => {
        if (!await checkAuth(req, res)) return;
        await ensureCanonicalStorage();
        res.json(appDataStore.pluginStorageFootprint());
    });

    app.get('/api/read', async (req, res) => {
        if(!await checkAuth(req, res)){
            return;
        }
        const key = headerAssetKey(req, res);
        if (key === null) return;
        // database.bin is a compatibility projection of canonical storage.
        if (key === 'database/database.bin') {
            await ensureCanonicalStorage();
            if (!appDataStore.getState().initialized) {
                res.setHeader('x-db-etag', MISSING_DATABASE_ETAG);
                return res.send();
            }
            const value = Buffer.from(encodeRisuSaveLegacy(visibleDatabase(exportCompatibilityDatabase())));
            const etag = computeBufferEtag(value);
            if (req.headers['if-none-match'] === etag) {
                return res.status(304).end();
            }
            res.setHeader('x-db-etag', etag);
            res.setHeader('Content-Type', 'application/octet-stream');
            return res.send(value);
        }
        let value = null;
        if (key.startsWith('inlay/')) {
            value = await readInlayAssetPayload(key.slice('inlay/'.length));
        } else if (key.startsWith('inlay_info/')) {
            value = await readInlayInfoPayload(key.slice('inlay_info/'.length));
        } else {
            value = kvGet(key);
        }
        if (value === null) return res.send();
        res.setHeader('Content-Type', 'application/octet-stream');
        res.send(value);
    });

    app.get('/api/remove', async (req, res) => {
        if(!await checkAuth(req, res)){
            return;
        }
        const key = headerAssetKey(req, res);
        if (key === null) return;
        if (key === 'database/database.bin') {
            return res.status(410).json({
                error: 'database.bin is a virtual import/export projection and cannot be removed',
                code: 'DATABASE_BIN_PROJECTION_ONLY',
            });
        }
        await queueStorageOperation(async () => {
            if (key.startsWith('inlay/')) {
                const id = key.slice('inlay/'.length)
                await deleteInlayFile(id)
                kvDel(key);
                kvDel(`inlay_thumb/${id}`);
                kvDel(`inlay_info/${id}`);
                return;
            }
            if (key.startsWith('inlay_info/')) {
                await fs.unlink(getInlaySidecarPath(key.slice('inlay_info/'.length))).catch(() => {});
            }
            kvDel(key);
        });
        res.send({ success: true });
    });

    async function withoutHiddenInlays(ids) {
        await ensureCanonicalStorage();
        if (!appDataStore.getState().initialized) return ids;
        const isHidden = createHiddenInlayFilter(appDataStore.exportFolderProjection());
        return ids.filter((id) => {
            const raw = kvGet(`inlay_meta/${id}`);
            if (!raw) return true;
            try {
                return !isHidden(JSON.parse(Buffer.from(raw).toString('utf-8')));
            } catch {
                return true;
            }
        });
    }

    app.get('/api/list', async (req, res) => {
        if(!await checkAuth(req, res)){
            return;
        }
        const keyPrefix = req.headers['key-prefix'] || '';
        const requestedLimit = Number(req.headers['key-limit']);
        const requestedOffset = Number(req.headers['key-offset']);
        const listOptions = req.headers['key-order'] === 'updated-desc'
            && Number.isSafeInteger(requestedLimit)
            && requestedLimit > 0
            ? {
                order: 'updated-desc',
                limit: Math.min(requestedLimit, 5000),
                offset: Number.isSafeInteger(requestedOffset) && requestedOffset > 0
                    ? requestedOffset
                    : 0,
            }
            : undefined;
        const keySearch = keyPrefix !== 'inlay/' && typeof req.headers['key-search'] === 'string'
            ? Buffer.from(req.headers['key-search'], 'hex').toString('utf-8')
            : '';
        let data;
        let matched;
        if (keyPrefix === 'inlay/') {
            let ids = [...new Set((await listInlayFiles()).map((entry) => entry.id))];
            if (isPrivacyGuardActive()) ids = await withoutHiddenInlays(ids);
            data = ids.map((id) => `inlay/${id}`);
        } else if (keySearch) {
            const result = kvSearchJson(keyPrefix || undefined, keySearch, {
                ...listOptions,
                field: req.headers['key-search-field'] || undefined,
                caseSensitive: req.headers['key-search-case'] === 'sensitive',
            });
            data = result.keys;
            matched = result.total;
        } else {
            data = kvList(keyPrefix || undefined, listOptions);
        }
        res.send({
            success: true,
            content: data,
            total: keyPrefix === 'inlay/' ? data.length : kvCount(keyPrefix || undefined),
            ...matched !== undefined ? { matched } : {},
            ...req.headers['key-bytes'] === '1' && keyPrefix !== 'inlay/' ? { bytes: kvBytes(keyPrefix || undefined) } : {},
        });
    });

    app.post('/api/write', binaryBodyParser('2gb'), async (req, res) => {
        if(!await checkAuth(req, res)){
            return;
        }
        if (!requireSyncClientId(req, res)) return;
        const fileContent = req.body;
        if (!fileContent) {
            sendApiError(res, 400, codes.INVALID_FILE_PATH);
            return;
        }
        const key = headerAssetKey(req, res);
        if (key === null) return;
        await queueStorageOperation(async () => {
            let databaseForEtag = null;

            if (key === 'database/database.bin') {
                const ifMatch = req.headers['x-if-match'];
                await ensureCanonicalStorage();
                let currentEtag = MISSING_DATABASE_ETAG;
                if (appDataStore.getState().initialized) {
                    currentEtag = computeDatabaseEtagFromObject(visibleDatabase(exportCompatibilityDatabase()));
                }
                if (appDataStore.getState().initialized && !ifMatch) {
                    res.status(428).send({
                        error: 'x-if-match is required for compatibility database import',
                        code: 'DATABASE_IMPORT_PRECONDITION_REQUIRED',
                        currentEtag,
                    });
                    return;
                }
                if (ifMatch && ifMatch !== currentEtag) {
                    res.status(409).send({
                        error: 'ETag mismatch - concurrent modification detected',
                        currentEtag
                    });
                    return;
                }
            }

            if (key.startsWith('inlay/')) {
                const id = key.slice('inlay/'.length)
                let decoded;
                try {
                    decoded = decodeInlayAsset(fileContent);
                } catch (error) {
                    return res.status(400).send({ error: error.message });
                }
                const { metadata: parsed, bytes: buffer } = decoded;
                const type = parsed.type;
                const ext = normalizeInlayExt(parsed.ext);
                await writeInlayFile(id, ext, buffer, {
                    ext,
                    name: typeof parsed?.name === 'string' ? parsed.name : id,
                    type,
                    height: typeof parsed?.height === 'number' ? parsed.height : undefined,
                    width: typeof parsed?.width === 'number' ? parsed.width : undefined,
                });
                kvDel(key);
                kvDel(`inlay_thumb/${id}`);
                kvDel(`inlay_info/${id}`);
            } else if (key.startsWith('inlay_info/')) {
                const id = key.slice('inlay_info/'.length)
                const parsed = JSON.parse(Buffer.from(fileContent).toString('utf-8'));
                await writeInlaySidecar(id, parsed);
                kvDel(key);
            } else if (key === 'database/database.bin') {
                // Compatibility import; ordinary saves use PATCH /api/database.
                try {
                    let incomingDb = normalizeLegacyDatabaseProjection(
                        await decodeRisuSave(fileContent),
                    ).database;
                    const currentDb = appDataStore.getState().initialized
                        ? appDataStore.exportProjection({ includeMessages: true })
                        : { characters: [] };
                    if (isPrivacyGuardActive()) {
                        incomingDb = mergeHiddenFolders(currentDb, incomingDb);
                        restoreGenerationOwnedMetadata(incomingDb, currentDb);
                    }
                    // A chat without a message list is not full content, whatever
                    // it claims to be. Importing it would replace the stored body
                    // with an empty one, so reject the whole import instead.
                    const withoutBody = [];
                    for (const character of incomingDb.characters ?? []) {
                        for (const chat of character?.chats ?? []) {
                            if (!Array.isArray(chat?.message)) {
                                withoutBody.push(`${character.chaId}/${chat?.id}`);
                            }
                        }
                    }
                    if (withoutBody.length > 0) {
                        return res.status(400).json({
                            error: 'Compatibility import requires full chat content',
                            chats: withoutBody.slice(0, 5),
                        });
                    }
                    withTransaction(sqliteDb, () => {
                        if (isPrivacyGuardActive()) {
                            // The import cannot see bookmarks on hidden chats, so it must not replace them.
                            bookmarkStore.stripDatabaseCompatibility(incomingDb);
                        } else {
                            bookmarkStore.replaceDatabaseCompatibility(incomingDb);
                        }
                        appDataStore.replaceFromProjection(incomingDb, {
                            expectedRevision: appDataStore.getState().revision,
                        });
                    });
                    databaseForEtag = exportCompatibilityDatabase();
                } catch (e) {
                    logger.error('[Write] Compatibility database import failed:', e);
                    if (e?.code === codes.UNSUPPORTED_REMOTE_SAVE) {
                        res.status(400).json({ error: e.message, code: e.code });
                    } else {
                        res.status(500).json({ error: 'Database import failed' });
                    }
                    return;
                }
            } else {
                kvSet(key, fileContent);
            }

            let etag;
            if (key === 'database/database.bin') {
                syncTrashRetention();
                etag = computeDatabaseEtagFromObject(visibleDatabase(databaseForEtag));
                createBackupAndRotate();
                broadcastDatabaseInvalidated(req);
            }

            res.send({ success: true, etag });
        });
    });

}

export { installAssetRoutes };
