import { checkpointDatabase, openDatabase, walPragmas, withTransaction } from './sqlite.js';
import path from 'node:path';
import fs from 'node:fs';
import { createChunkStore } from './chunkStore.js';
import { migrateMainDatabase } from './mainDatabaseSchema.js';
import { getSaveDir } from './saveDir.js';

const saveDir = getSaveDir();
fs.mkdirSync(saveDir, { recursive: true });
const dbPath = path.join(saveDir, 'risuai.db');
// Container /tmp is often tmpfs and Termux may lack it; a large VACUUM spills there.
if (!process.env.SQLITE_TMPDIR) {
    process.env.SQLITE_TMPDIR = saveDir;
}
const db = openDatabase(dbPath);

const VACUUM_DISK_SPACE_MULTIPLIER = 2.2;

db.exec(`
  ${walPragmas()}
  PRAGMA cache_size = -64000;
  PRAGMA temp_store = MEMORY;
  PRAGMA mmap_size = 268435456;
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

// Built before migrateFromSaveDir so the legacy blob can be chunked.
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
// Matching parsed top-level strings keeps JSON field names and escapes from producing hits.
const KV_JSON_MATCH = `CASE WHEN json_valid(CAST(kv.value AS TEXT)) THEN EXISTS (
    SELECT 1 FROM json_each(CAST(kv.value AS TEXT)) AS field
    WHERE field.type = 'text' AND (? IS NULL OR field.key = ?)
        AND instr(CASE WHEN ? THEN text_fold(field.value) ELSE field.value END, ?) > 0
) ELSE 0 END`;
const queryKvSearchRecent = prepareKvPrefixQuery(
    'SELECT key FROM kv', 'iterate', ' ORDER BY updated_at DESC, rowid DESC', KV_JSON_MATCH
);

function prepareKvPrefixQuery(query, method, suffix = '', where = '') {
    const all = db.prepare(`${query}${where ? ` WHERE ${where}` : ''}${suffix}`);
    const and = where ? ` AND ${where}` : '';
    const range = db.prepare(`${query} WHERE key >= ? AND key < ?${and}${suffix}`);
    const like = db.prepare(`${query} WHERE key LIKE ? ESCAPE '\\'${and}${suffix}`);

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

function pageBounds(options) {
    return {
        limit: Number.isSafeInteger(options.limit) && options.limit > 0
            ? Math.min(options.limit, 5000)
            : null,
        offset: Number.isSafeInteger(options.offset) && options.offset > 0
            ? options.offset
            : 0,
    };
}

function kvList(prefix, options = {}) {
    const { limit, offset } = pageBounds(options);
    const rows = options.order === 'updated-desc' && limit !== null
        ? queryKvRecent(prefix, limit, offset)
        : queryKvList(prefix);
    return rows.map(r => r.key);
}

function kvSearchJson(prefix, query, options = {}) {
    const fold = options.caseSensitive ? 0 : 1;
    const match = [options.field ?? null, options.field ?? null, fold, fold ? query.toLowerCase() : query];
    const { limit, offset } = pageBounds(options);
    // One scan yields both the page and the total; a separate COUNT would rescan every value.
    const keys = [];
    let total = 0;
    for (const row of queryKvSearchRecent(prefix, ...match)) {
        if (total >= offset && (limit === null || keys.length < limit)) keys.push(row.key);
        total++;
    }
    return { keys, total };
}

const checkpointWal = mode => checkpointDatabase(db, mode);

function estimateVacuumRequiredBytes(databaseBytes) {
    return Math.ceil(Math.max(0, databaseBytes) * VACUUM_DISK_SPACE_MULTIPLIER);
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
    kvSearchJson,
    queryKvSizes as kvListWithSizes,
    kvGetUpdatedAt,
    checkpointWal,
    estimateVacuumRequiredBytes,
};
