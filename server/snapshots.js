import { withTransaction } from './sqlite.js';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { captureSnapshot, encodeSnapshotRecord, decodeSnapshotRecord } from './snapshotFormat.js';
import { createSnapshotKey, trimSnapshots } from './snapshotWorker.js';
import { normalizeBackupNote } from './backupNotes.js';
import { migrateLegacySnapshots } from './migrations/snapshots.js';
import { codes, createApiError } from './utils/apiErrors.js';

const DB_BACKUP_PREFIX = 'database/dbbackup-';
const SNAPSHOT_LIMIT_COUNT_KEY = 'config/snapshot-max-count';
const SNAPSHOT_LIMIT_BYTES_KEY = 'config/snapshot-max-bytes';
const SNAPSHOT_LIMIT_DEFAULT_COUNT = 20;
const SNAPSHOT_LIMIT_DEFAULT_BYTES = 500 * 1024 * 1024;
// Bound retention so a stray settings update cannot exhaust storage.
const SNAPSHOT_LIMIT_MIN_COUNT = 1;
const SNAPSHOT_LIMIT_MAX_COUNT = 100;
const SNAPSHOT_LIMIT_MIN_BYTES = 10 * 1024 * 1024;
const SNAPSHOT_LIMIT_MAX_BYTES = 50 * 1024 * 1024 * 1024;
const SNAPSHOT_PREFIXES = { automatic: 'database/', manual: 'database/manual-' };
const SNAPSHOT_ID = /^dbbackup-(\d+)\.bin$/;
const MANUAL_NOTE_PREFIX = 'manual-snapshot-note/';
const BACKUP_INTERVAL_MS = process.env.POCKETRISU_BACKUP_INTERVAL_MS
    ? Number(process.env.POCKETRISU_BACKUP_INTERVAL_MS)
    : 5 * 60 * 1000;

function createSnapshotService({
    sqliteDb,
    chunkStore,
    kvGet,
    kvSet,
    kvSetChunked,
    kvDel,
    kvSize,
    kvList,
    snapshotSetUsage,
    appDataStore,
    bookmarkStore,
    logger,
    backupLocation,
    queueStorageOperation,
    prepareDatabaseExport,
    normalizeLegacyDatabaseProjection,
    syncTrashRetention,
}) {
    let lastBackupTime = null;
    let backupRotationScheduled = false;

    function readSnapshotConfigInt(key, fallback, min, max) {
        try {
            const raw = kvGet(key);
            if (!raw) return fallback;
            const n = parseInt(Buffer.from(raw).toString('utf-8').trim(), 10);
            if (!Number.isFinite(n)) return fallback;
            return Math.min(max, Math.max(min, n));
        } catch { return fallback; }
    }

    function getSnapshotLimits() {
        return {
            maxCount: readSnapshotConfigInt(
                SNAPSHOT_LIMIT_COUNT_KEY, SNAPSHOT_LIMIT_DEFAULT_COUNT,
                SNAPSHOT_LIMIT_MIN_COUNT, SNAPSHOT_LIMIT_MAX_COUNT,
            ),
            maxBytes: readSnapshotConfigInt(
                SNAPSHOT_LIMIT_BYTES_KEY, SNAPSHOT_LIMIT_DEFAULT_BYTES,
                SNAPSHOT_LIMIT_MIN_BYTES, SNAPSHOT_LIMIT_MAX_BYTES,
            ),
        };
    }

    function deleteSnapshotStateRows(key) {
        kvDel(key);
        bookmarkStore.deleteSnapshot(key);
    }

    function trimSnapshotsToLimits() {
        const { maxCount, maxBytes } = getSnapshotLimits();
        return trimSnapshots(sqliteDb, chunkStore, DB_BACKUP_PREFIX, maxCount, maxBytes);
    }

    function limitSettings() {
        const keys = kvList(DB_BACKUP_PREFIX);
        const usage = snapshotSetUsage(keys);
        return { ...getSnapshotLimits(), currentCount: keys.length, currentBytes: usage.bytes, logicalBytes: usage.logicalBytes,
            bounds: { minCount: SNAPSHOT_LIMIT_MIN_COUNT, maxCount: SNAPSHOT_LIMIT_MAX_COUNT,
                minBytes: SNAPSHOT_LIMIT_MIN_BYTES, maxBytes: SNAPSHOT_LIMIT_MAX_BYTES },
            defaults: { count: SNAPSHOT_LIMIT_DEFAULT_COUNT, bytes: SNAPSHOT_LIMIT_DEFAULT_BYTES } };
    }

    function setLimits(limits) {
        kvSet(SNAPSHOT_LIMIT_COUNT_KEY, Buffer.from(String(limits.maxCount)));
        kvSet(SNAPSHOT_LIMIT_BYTES_KEY, Buffer.from(String(limits.maxBytes)));
        return trimSnapshotsToLimits().removed;
    }

    function validateKind(kind) {
        if (typeof kind !== 'string' || !Object.hasOwn(SNAPSHOT_PREFIXES, kind)) throw createApiError(codes.INVALID_SNAPSHOT_KEY, 400);
    }

    function storageKey(kind, id) {
        validateKind(kind);
        if (typeof id !== 'string' || !SNAPSHOT_ID.test(id)) {
            throw createApiError(codes.INVALID_SNAPSHOT_KEY, 400);
        }
        return SNAPSHOT_PREFIXES[kind] + id;
    }

    function readNote(id) {
        const raw = kvGet(MANUAL_NOTE_PREFIX + id);
        return raw ? Buffer.from(raw).toString('utf8') : '';
    }

    function writeNote(id, value) {
        const note = normalizeBackupNote(value);
        if (note) kvSet(MANUAL_NOTE_PREFIX + id, Buffer.from(note));
        else kvDel(MANUAL_NOTE_PREFIX + id);
        return note;
    }

    function info(kind, id) {
        const size = kvSize(storageKey(kind, id));
        return size == null ? null : { kind, id, size, timestamp: Number(id.match(SNAPSHOT_ID)[1]) * 100,
            note: kind === 'manual' ? readNote(id) : '' };
    }

    function read(kind, id) {
        const key = storageKey(kind, id);
        const blob = kvGet(key);
        if (!blob) throw createApiError(codes.SNAPSHOT_NOT_FOUND, 404);
        const record = decodeSnapshotRecord(Buffer.from(blob));
        // Released automatic snapshots may keep bookmarks outside the record.
        record.bookmarks ??= bookmarkStore.getSnapshotCatalog(key);
        return record;
    }

    function* list(kind) {
        const kinds = kind === undefined ? Object.keys(SNAPSHOT_PREFIXES) : [kind];
        const entries = kinds.flatMap(kind => {
            validateKind(kind);
            return kvList(SNAPSHOT_PREFIXES[kind] + 'dbbackup-')
                .map(key => ({ kind, id: key.slice(SNAPSHOT_PREFIXES[kind].length) })).filter(({ id }) => SNAPSHOT_ID.test(id));
        }).sort((a, b) => Number(b.id.match(SNAPSHOT_ID)[1]) - Number(a.id.match(SNAPSHOT_ID)[1]));
        for (const { kind, id } of entries) {
            const snapshot = info(kind, id);
            if (snapshot) yield snapshot;
        }
    }

    function saveManual(record, note, timestamp) {
        const key = createSnapshotKey(sqliteDb, SNAPSHOT_PREFIXES.manual + 'dbbackup-', timestamp);
        const id = key.slice(SNAPSHOT_PREFIXES.manual.length);
        kvSetChunked(key, Buffer.from(encodeSnapshotRecord(record)));
        writeNote(id, note);
        return info('manual', id);
    }

    function create(note = '') {
        return queueStorageOperation(async () => {
            await prepareDatabaseExport();
            if (!appDataStore.getState().initialized) throw createApiError(codes.DATABASE_NOT_FOUND, 404);
            return withTransaction(sqliteDb, () => saveManual(captureSnapshot(appDataStore, bookmarkStore), note));
        });
    }

    function remove(kind, id) {
        return queueStorageOperation(() => withTransaction(sqliteDb, () => {
            const key = storageKey(kind, id);
            if (kvSize(key) == null) throw createApiError(codes.SNAPSHOT_NOT_FOUND, 404);
            deleteSnapshotStateRows(key);
            if (kind === 'manual') kvDel(MANUAL_NOTE_PREFIX + id);
        }));
    }

    function setNote(kind, id, value) {
        return queueStorageOperation(() => withTransaction(sqliteDb, () => {
            const note = normalizeBackupNote(value);
            if (!info(kind, id)) throw createApiError(codes.SNAPSHOT_NOT_FOUND, 404);
            if (kind === 'manual') { writeNote(id, note); return info(kind, id); }
            if (!note) throw Object.assign(new Error('A note is required to preserve this snapshot'), { statusCode: 400 });
            const record = read(kind, id);
            const snapshot = saveManual(record, note, Number(id.match(SNAPSHOT_ID)[1]) * 100);
            deleteSnapshotStateRows(storageKey(kind, id));
            return snapshot;
        }));
    }

    function restore(kind, id) {
        return queueStorageOperation(async () => {
            await prepareDatabaseExport();
            const record = read(kind, id);
            record.root = normalizeLegacyDatabaseProjection(record.root).database;
            record.characters = record.characters.map(character => normalizeLegacyDatabaseProjection({ characters: [character] }).database.characters[0]);
            // Snapshots taken before tag names moved to the root keep them in the bookmark catalog.
            if (!Array.isArray(record.root.bookmarkTags) && Array.isArray(record.bookmarks?.tags)) {
                record.root.bookmarkTags = record.bookmarks.tags;
            }
            withTransaction(sqliteDb, () => {
                if (record.bookmarks) bookmarkStore.replaceCatalog(record.bookmarks);
                else bookmarkStore.replaceDatabaseRecords([record.root, ...record.characters.map(character => ({ characters: [character] }))]);
                bookmarkStore.stripDatabaseCompatibility(record.root);
                for (const character of record.characters) bookmarkStore.stripDatabaseCompatibility({ characters: [character] });
                appDataStore.replaceSnapshot(record);
            });
            syncTrashRetention();
        });
    }

    function createBackupAndRotate() {
        const now = Date.now();
        if (lastBackupTime && now - lastBackupTime < BACKUP_INTERVAL_MS) {
            return;
        }
        lastBackupTime = now;

        withTransaction(sqliteDb, () => {
            if (!appDataStore.getState().initialized) {
                throw new Error('Cannot create snapshot: relational database is missing');
            }
            const backupKey = createSnapshotKey(sqliteDb, DB_BACKUP_PREFIX);
            const record = captureSnapshot(appDataStore, bookmarkStore);
            kvSetChunked(backupKey, Buffer.from(encodeSnapshotRecord(record)));
            trimSnapshotsToLimits();
        });
    }

    function scheduleBackupAndRotate() {
        const now = Date.now();
        if (backupRotationScheduled
            || (lastBackupTime && now - lastBackupTime < BACKUP_INTERVAL_MS)) {
            return;
        }
        backupRotationScheduled = true;
        lastBackupTime = now;
        setImmediate(() => {
            const limits = getSnapshotLimits();
            const worker = new Worker(path.join(import.meta.dirname, 'snapshotWorker.js'), {
                workerData: {
                    dbPath: sqliteDb.location(),
                    prefix: DB_BACKUP_PREFIX,
                    maxCount: limits.maxCount,
                    maxBytes: limits.maxBytes,
                },
            });
            let reported = false;
            worker.once('message', message => {
                reported = true;
                if (!message?.ok) {
                    lastBackupTime = null;
                    logger.warn('[Snapshot] Worker rotation failed:', message?.error ?? 'unknown error');
                }
            });
            worker.once('error', error => {
                reported = true;
                lastBackupTime = null;
                logger.warn('[Snapshot] Worker failed:', error);
            });
            worker.once('exit', code => {
                if (!reported && code !== 0) {
                    lastBackupTime = null;
                    logger.warn(`[Snapshot] Worker exited with code ${code}`);
                }
                backupRotationScheduled = false;
            });
        });
    }

    return {
        getSnapshotLimits,
        limitSettings, setLimits, list, create, remove, setNote, restore,
        migrateLegacySnapshots: () => migrateLegacySnapshots({
            sqliteDb, kvGet, kvSet, kvSetChunked, kvSize, kvList, backupLocation, logger,
            filenamePattern: SNAPSHOT_ID,
            manualSnapshotKey: id => storageKey('manual', id),
            writeManualNote: writeNote,
        }),
        createBackupAndRotate,
        scheduleBackupAndRotate,
    };
}

function patchSnapshotLimits(patch, current) {
    const next = { ...current, ...patch };
    for (const [field, min, max] of [['maxCount', SNAPSHOT_LIMIT_MIN_COUNT, SNAPSHOT_LIMIT_MAX_COUNT],
        ['maxBytes', SNAPSHOT_LIMIT_MIN_BYTES, SNAPSHOT_LIMIT_MAX_BYTES]]) {
        if (typeof next[field] !== 'number' || !Number.isFinite(next[field]) || next[field] < min || next[field] > max) {
            throw Object.assign(new Error(`${field} out of range (${min}-${max})`), { statusCode: 400 });
        }
        next[field] = Math.floor(next[field]);
    }
    return next;
}

export { createSnapshotService, patchSnapshotLimits };
