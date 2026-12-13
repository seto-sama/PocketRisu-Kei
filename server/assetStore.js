import { withTransaction } from './sqlite.js';
import { cacheBatchSize } from '../shared/cacheStorage.mjs';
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
    sqliteDb, kvGet, kvSet, kvDel, kvList, kvListWithSizes, kvSearchJson, kvCount, kvBytes,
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

    async function readMany(keys) {
        if (!Array.isArray(keys)) throw createApiError(codes.INVALID_FILE_PATH, 400);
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

    function mutateCacheBatch({ entries, remove }) {
        const items = entries ?? remove;
        if (!Array.isArray(items) || !items.length || items.length > cacheBatchSize) {
            throw createApiError(codes.INVALID_FILE_PATH, 400);
        }
        for (const item of items) {
            const key = entries ? item.key : item;
            if (target(key).prefix || !key.startsWith('cache/')) throw createApiError(codes.INVALID_FILE_PATH, 400);
        }
        return queueStorageOperation(() => withTransaction(sqliteDb, () => {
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

    return { read, readMany, write, remove, list, mutateCacheBatch };
}

export { createAssetStore, decodeAssetKey };
