import { openDatabase, withTransaction } from './sqlite.js';
import path from 'node:path';
import fs from 'node:fs';
import { createChunkStore } from './chunkStore.js';
import { migrateMainDatabase } from './mainDatabaseSchema.js';

const saveDir = path.join(process.cwd(), 'save');
fs.mkdirSync(saveDir, { recursive: true });
const dbPath = path.join(saveDir, 'risuai.db');
// Container /tmp is often tmpfs and Termux may lack it; a large VACUUM spills there.
if (!process.env.SQLITE_TMPDIR) {
    process.env.SQLITE_TMPDIR = saveDir;
}
const db = openDatabase(dbPath);

const VACUUM_DISK_SPACE_MULTIPLIER = 2.2;

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA cache_size = -64000;
  PRAGMA temp_store = MEMORY;
  PRAGMA mmap_size = 268435456;
  -- Without a limit, a one-time spike leaves the -wal file at its peak size forever.
  PRAGMA journal_size_limit = 268435456;
`);
migrateMainDatabase(db);

db.exec(`
  CREATE TABLE IF NOT EXISTS kv (
    key        TEXT    PRIMARY KEY,
    value      BLOB    NOT NULL,
    updated_at INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000)
  )
`);

const migrationMarker = path.join(saveDir, '.migrated_to_sqlite');

function migrateFromSaveDir() {
    if (fs.existsSync(migrationMarker)) return;

    let files;
    try {
        files = fs.readdirSync(saveDir);
    } catch {
        return;
    }

    const hexFiles = files.filter(f => /^[0-9a-fA-F]+$/.test(f));
    if (hexFiles.length === 0) return;

    console.log(`[DB] Migrating ${hexFiles.length} file(s) from /save/ to SQLite...`);
    const insert = db.prepare('INSERT OR IGNORE INTO kv (key, value, updated_at) VALUES (?, ?, ?)');
    const now = Date.now();

    withTransaction(db, () => {
        hexFiles.forEach((file, i) => {
            if (i % 100 === 0 || i === hexFiles.length - 1) {
                console.log(`[DB] Migrating... ${i + 1}/${hexFiles.length}`);
            }
            const key = Buffer.from(file, 'hex').toString('utf-8');
            const value = fs.readFileSync(path.join(saveDir, file));
            // Chunk the legacy blob so an oversized database.bin does not hit the BLOB bind limit.
            if (key === DB_BLOB_KEY) chunkStore.putValue(key, value);
            else insert.run(key, value, now);
        });
    });

    fs.writeFileSync(migrationMarker, new Date().toISOString(), 'utf-8');
    console.log(`[DB] Migration complete. ${hexFiles.length} files preserved in /save/.`);
    console.log('[DB] After verifying the migration, archive or remove the original hex-named files manually if desired.');
}

// Only large values are chunked; built before migrateFromSaveDir so the legacy blob can be.
const DB_BLOB_KEY = 'database/database.bin';
const chunkStore = createChunkStore(db);

migrateFromSaveDir();

const sql = db.createTagStore();
const queryKvList = prepareKvPrefixQuery('SELECT key FROM kv', 'all');
const queryKvCount = prepareKvPrefixQuery('SELECT COUNT(*) AS total FROM kv', 'get');
const queryKvRecent = prepareKvPrefixQuery(
    'SELECT key FROM kv', 'all', ' ORDER BY updated_at DESC, rowid DESC LIMIT ? OFFSET ?'
);
const queryKvSizes = prepareKvPrefixQuery('SELECT key, LENGTH(value) AS size FROM kv', 'all');
const queryKvDelete = prepareKvPrefixQuery('DELETE FROM kv', 'run');
const queryKvBytes = prepareKvPrefixQuery('SELECT COALESCE(SUM(LENGTH(value)), 0) AS bytes FROM kv', 'get');

function prepareKvPrefixQuery(query, method, suffix = '') {
    const all = db.prepare(query + suffix);
    const range = db.prepare(`${query} WHERE key >= ? AND key < ?${suffix}`);
    const like = db.prepare(`${query} WHERE key LIKE ? ESCAPE '\\'${suffix}`);

    return (prefix, ...args) => {
        if (!prefix) return all[method](...args);

        // An ASCII suffix can be incremented to form a BINARY index upper bound.
        const last = prefix.charCodeAt(prefix.length - 1);
        if (last >= 0x20 && last <= 0x7e) {
            const upper = prefix.slice(0, -1) + String.fromCharCode(last + 1);
            return range[method](prefix, upper, ...args);
        }
        const escaped = prefix.replace(/[\\%_]/g, '\\$&');
        return like[method](`${escaped}%`, ...args);
    };
}

function kvSet(key, value) {
    if (key === DB_BLOB_KEY) chunkStore.putValue(key, value);
    else sql.run`INSERT OR REPLACE INTO kv (key, value, updated_at) VALUES (${key}, ${value}, ${Date.now()})`;
}

function kvGetUpdatedAt(key) {
    return sql.get`SELECT updated_at FROM kv WHERE key = ${key}`?.updated_at ?? null;
}

function kvList(prefix, options = {}) {
    const limit = Number.isSafeInteger(options.limit) && options.limit > 0
        ? Math.min(options.limit, 5000)
        : null;
    const offset = Number.isSafeInteger(options.offset) && options.offset > 0
        ? options.offset
        : 0;
    const rows = options.order === 'updated-desc' && limit !== null
        ? queryKvRecent(prefix, limit, offset)
        : queryKvList(prefix);
    return rows.map(r => r.key);
}

function checkpointWal(mode = 'TRUNCATE') {
    return db.prepare(`PRAGMA wal_checkpoint(${mode})`).get();
}

function estimateVacuumRequiredBytes(databaseBytes) {
    return Math.ceil(Math.max(0, databaseBytes) * VACUUM_DISK_SPACE_MULTIPLIER);
}

function vacuumDatabase() {
    const previousTempStore = sql.get`PRAGMA temp_store`.temp_store;
    db.exec('PRAGMA temp_store = FILE');
    try {
        db.exec('VACUUM');
    } finally {
        db.exec(`PRAGMA temp_store = ${previousTempStore}`);
    }
}

export const kvGet = chunkStore.getValue;
export const kvSetChunked = chunkStore.putValue;
export const kvDel = chunkStore.dropValue;
export const kvCount = prefix => queryKvCount(prefix).total;
export const kvBytes = prefix => queryKvBytes(prefix).bytes;
export const kvDelPrefix = prefix => { queryKvDelete(prefix); };
export const kvSize = chunkStore.sizeValue;
export const gcChunks = chunkStore.gc;
export const reclaimableChunkBytes = chunkStore.reclaimableBytes;
export const snapshotSetUsage = chunkStore.keySetUsage;
export {
    db,
    chunkStore,
    kvSet,
    kvList,
    queryKvSizes as kvListWithSizes,
    kvGetUpdatedAt,
    checkpointWal,
    estimateVacuumRequiredBytes,
    vacuumDatabase,
};
