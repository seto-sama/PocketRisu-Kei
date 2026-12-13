import { needsImageCompression } from '../src/ts/media/imageType.ts';
import { cardBatchCount, isStoredCardAsset, maxCardAssetBytes } from '../src/ts/storage/charx.ts';
import { withTransaction } from './sqlite.js';
import { hash } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import { cacheBatches, cacheBatchSize, cacheDeleteBatchSize, hashedStorageKey, llmTranslateCachePrefix, hypaVectorCachePrefix } from '../shared/cacheStorage.mjs';
import { createHiddenInlayFilter } from './privacyGuardFilter.js';
import { codes, createApiError } from './utils/apiErrors.js';
import { decodeInlayAsset } from '../src/ts/storage/inlayTransport.ts';

function decodeAssetKey(hexKey) {
    if (typeof hexKey !== 'string' || !/^(?:[0-9a-f]{2})+$/i.test(hexKey)) {
        throw createApiError(codes.INVALID_FILE_PATH, 400);
    }
    const key = Buffer.from(hexKey, 'hex').toString('utf8');
    if (Buffer.from(key, 'utf8').toString('hex') !== hexKey.toLowerCase() || key.includes('\0')) {
        throw createApiError(codes.INVALID_FILE_PATH, 400);
    }
    return key;
}

function createAssetStore({
    sqliteDb, kvGet, kvSet, kvDel, kvDelPrefix, kvPage, kvList, kvListWithSizes, kvSearchJson, kvCount, kvBytes,
    inlayService, queueStorageOperation,
    appDataStore, ensureCanonicalStorage, isPrivacyGuardActive,
}) {
    function target(key) {
        if (typeof key !== 'string' || !key || key.includes('\0')) {
            throw createApiError(codes.INVALID_FILE_PATH, 400);
        }
        for (const prefix of ['inlay/', 'inlay_info/']) {
            if (!key.startsWith(prefix)) continue;
            const id = key.slice(prefix.length);
            if (!inlayService.isSafeInlayId(id)) throw createApiError(codes.INVALID_FILE_PATH, 400);
            return { prefix, id };
        }
        // Generated and retired namespaces must never become KV entries.
        if (key.startsWith('inlay_thumb/') || key.startsWith('inlay_video_thumb/') || key.startsWith('inlay_meta/')) {
            throw createApiError(codes.INVALID_FILE_PATH, 400);
        }
        return { prefix: '', id: key };
    }

    async function read(key) {
        const { prefix, id } = target(key);
        if (prefix === 'inlay/') return inlayService.readInlayAssetPayload(id);
        if (prefix === 'inlay_info/') return inlayService.readInlayInfoPayload(id);
        return kvGet(key);
    }

    // These JSON caches use inline KV values and never reference chunk manifests.
    const inlineCacheKey = key => typeof key === 'string' && !key.includes('\0')
        && (key.startsWith(llmTranslateCachePrefix) || key.startsWith(hypaVectorCachePrefix));

    async function readMany(keys) {
        if (!Array.isArray(keys)) throw createApiError(codes.INVALID_FILE_PATH, 400);
        if (keys.length && keys.every(key => inlineCacheKey(key) || isStoredCardAsset(key))) {
            return sqliteDb.prepare(`SELECT kv.key, kv.value FROM json_each(?) AS requested
                CROSS JOIN kv ON kv.key = requested.value ORDER BY requested.key`).all(JSON.stringify(keys));
        }
        const entries = [];
        for (const key of keys) {
            const value = await read(key);
            if (value !== null) entries.push({ key, value });
        }
        return entries;
    }

    async function write(key, bytes) {
        const { prefix, id } = target(key);
        if (!Buffer.isBuffer(bytes)) {
            const error = new Error('Asset writes require a binary body');
            error.statusCode = 415;
            throw error;
        }
        let value = bytes;
        try {
            if (prefix === 'inlay/') value = decodeInlayAsset(bytes);
            if (prefix === 'inlay_info/') {
                value = JSON.parse(bytes.toString('utf8'));
                if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid inlay metadata');
            }
        } catch (error) {
            error.statusCode = 400;
            throw error;
        }
        await queueStorageOperation(() => {
            if (prefix === 'inlay/') {
                const { metadata, bytes: media } = value;
                return inlayService.writeInlayFile(id, metadata.ext, media, metadata);
            }
            if (prefix === 'inlay_info/') return inlayService.writeInlaySidecar(id, value);
            kvSet(key, value);
        });
    }

    async function remove(key) {
        const { prefix, id } = target(key);
        await queueStorageOperation(() => {
            if (prefix === 'inlay/') return inlayService.deleteInlayFile(id);
            if (prefix === 'inlay_info/') return inlayService.deleteInlaySidecar(id);
            kvDel(key);
        });
    }

    function cardInfo(keys, inspectImages = false) {
        if (!Array.isArray(keys) || !keys.every(isStoredCardAsset)) throw createApiError(codes.INVALID_FILE_PATH, 400);
        const rows = sqliteDb.prepare(`SELECT length(kv.value) AS size,
            CASE WHEN ? THEN substr(kv.value, 1, 12) END AS header FROM json_each(?) AS requested
            LEFT JOIN kv ON kv.key = requested.value ORDER BY requested.key`).all(Number(inspectImages), JSON.stringify(keys));
        return {
            sizes: rows.map(row => row.size),
            needsCompression: rows.some(row => row.header && needsImageCompression(row.header)),
        };
    }

    function saveCardAssets(entries) {
        if (!entries.length || entries.length > cardBatchCount || entries.some(({ key, value }) =>
            value.length > maxCardAssetBytes || key !== `assets/${hash('sha256', value)}.png`)) {
            throw createApiError(codes.INVALID_FILE_PATH, 400);
        }
        return queueStorageOperation(() => withTransaction(sqliteDb, () => {
            for (const { key, value } of entries) kvSet(key, value);
        }));
    }

    function mutateCacheBatch({ entries, remove }) {
        const items = entries ?? remove;
        if (!Array.isArray(items) || !items.length || items.length > (entries ? cacheBatchSize : cacheDeleteBatchSize)) {
            throw createApiError(codes.INVALID_FILE_PATH, 400);
        }
        for (const item of items) {
            const key = entries ? item.key : item;
            if (target(key).prefix || !key.startsWith('cache/')) throw createApiError(codes.INVALID_FILE_PATH, 400);
        }
        return queueStorageOperation(() => withTransaction(sqliteDb, () => {
            if (remove && remove.every(inlineCacheKey)) {
                sqliteDb.prepare('DELETE FROM kv WHERE key IN (SELECT value FROM json_each(?))').run(JSON.stringify(remove));
                return;
            }
            for (const item of items) {
                if (entries) kvSet(item.key, item.value);
                else kvDel(item);
            }
        }));
    }

    async function list({ prefix = '', order, limit, offset, q = '', field, caseSensitive, withBytes } = {}) {
        const requestedLimit = Number(limit);
        const requestedOffset = Number(offset);
        const options = order === 'updated-desc' && Number.isSafeInteger(requestedLimit) && requestedLimit > 0
            ? { order, limit: Math.min(requestedLimit, 5000),
                offset: Number.isSafeInteger(requestedOffset) && requestedOffset > 0 ? requestedOffset : 0 }
            : undefined;
        if (prefix === 'inlay/') {
            let ids = [...new Set((await inlayService.listInlayFiles()).map(entry => entry.id))];
            if (isPrivacyGuardActive()) {
                await ensureCanonicalStorage();
                if (appDataStore.getState().initialized) {
                    const isHidden = createHiddenInlayFilter(appDataStore.exportFolderProjection());
                    const visible = [];
                    for (const id of ids) {
                        const info = await inlayService.readInlaySidecar(id);
                        if (!info?.meta || !isHidden(info.meta)) visible.push(id);
                    }
                    ids = visible;
                }
            }
            return { success: true, content: ids.map(id => `inlay/${id}`), total: ids.length };
        }
        // Full listings can include per-key sizes without loading any cache values.
        if (withBytes === '1' && !options && !q) {
            const rows = kvListWithSizes(prefix || undefined);
            return {
                success: true, content: rows.map(row => row.key), total: rows.length,
                sizes: rows.map(row => row.size),
                bytes: rows.reduce((sum, row) => sum + row.size, 0),
            };
        }
        const result = q ? kvSearchJson(prefix || undefined, q, {
            ...options, field, caseSensitive: caseSensitive === '1',
        }) : null;
        return {
            success: true,
            content: result ? result.keys : kvList(prefix || undefined, options),
            total: kvCount(prefix || undefined),
            ...(result ? { matched: result.total } : {}),
            ...(withBytes === '1' ? { bytes: kvBytes(prefix || undefined) } : {}),
        };
    }

    // Finish each SQLite statement before yielding to the socket.
    async function* cachePages(prefix) {
        let after = '';
        const decoder = new TextDecoder();
        while (true) {
            const rows = kvPage(prefix, after, cacheBatchSize);
            if (!rows.length) return;
            yield rows.map(({ key, value }) => {
                let payload;
                try { payload = JSON.parse(decoder.decode(value)); } catch { /* Legacy invalid cache entry. */ }
                return { key, bytes: value.byteLength, payload };
            });
            if (rows.length < cacheBatchSize) return;
            after = rows.at(-1).key;
            await setImmediate();
        }
    }

    async function* exportTranslations() {
        let first = true;
        for await (const page of cachePages(llmTranslateCachePrefix)) {
            let chunk = '';
            for (const { payload } of page) {
                if (typeof payload?.key !== 'string' || typeof payload.value !== 'string' || !payload.value.trim()) continue;
                chunk += (first ? '{' : ',') + JSON.stringify(payload.key) + ':' + JSON.stringify(payload.value) + '\n';
                first = false;
            }
            if (chunk) yield chunk;
        }
        yield first ? '{}' : '}';
    }

    async function* hypaMetadata() {
        for await (const page of cachePages(hypaVectorCachePrefix)) {
            yield JSON.stringify(page.map(({ key, bytes, payload }) => ({
                storageKey: key, bytes, cacheKey: payload?.key, content: payload?.value?.content,
            }))) + '\n';
        }
    }

    async function importTranslations(data, keys, progress) {
        let count = 0;
        for (const { batch, processed } of cacheBatches(keys)) {
            const entries = batch.filter(key => key.trim() && data[key].trim()).map(key => ({
                key: hashedStorageKey(llmTranslateCachePrefix, hash('sha256', key)),
                value: Buffer.from(JSON.stringify({ key, value: data[key] })),
            }));
            if (entries.length) {
                try {
                    await mutateCacheBatch({ entries });
                    count += entries.length;
                } catch { /* Rolled back batches are included in failed. */ }
            }
            if (!await progress.update({ processed, total: keys.length, count, failed: processed - count })) break;
        }
        return { count, failed: keys.length - count };
    }

    return {
        read, readMany, write, remove, list, cardInfo, saveCardAssets, mutateCacheBatch, exportTranslations, importTranslations, hypaMetadata,
        translationCount: () => kvCount(llmTranslateCachePrefix),
        clearTranslations: () => queueStorageOperation(() => kvDelPrefix(llmTranslateCachePrefix)),
    };
}

export { createAssetStore, decodeAssetKey };
