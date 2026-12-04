import { toBuffer, withTransaction } from './sqlite.js';
// Content-defined chunking keeps kv values under the BLOB bind limit and rewrites only changed chunks.

import crypto from 'node:crypto';
import zlib from 'node:zlib';

const CODEC_RAW = 0;
const CODEC_ZSTD = 1;

// Hashes cover the raw bytes, so compression never changes deduplication.
function encodeChunk(data) {
    const packed = zlib.zstdCompressSync(data);
    return packed.length < data.length ? { data: packed, codec: CODEC_ZSTD } : { data, codec: CODEC_RAW };
}

function decodeChunk({ data, codec }) {
    return codec === CODEC_ZSTD ? zlib.zstdDecompressSync(data) : toBuffer(data);
}

// Fixed gear table so identical content always cuts at the same boundaries.
const GEAR = new Uint32Array(256);
for (let i = 0; i < 256; i++) GEAR[i] = Math.imul(i + 1, 2654435761) >>> 0;

const MIN_SIZE = 4096;
const MAX_SIZE = 65536;
const MASK = 0x3fff; // ~16KB average chunk

function cdcSplit(buf) {
    const chunks = [];
    const len = buf.length;
    let start = 0;
    while (start < len) {
        const end = Math.min(start + MAX_SIZE, len);
        let cut = end;
        let h = 0;
        for (let i = Math.min(start + MIN_SIZE, len); i < end; i++) {
            h = ((h << 1) + GEAR[buf[i]]) >>> 0;
            if ((h & MASK) === 0) { cut = i + 1; break; }
        }
        const data = buf.subarray(start, cut);
        const hash = crypto.createHash('sha256').update(data).digest('hex');
        chunks.push({ hash, data });
        start = cut;
    }
    return chunks;
}

// kv.value is NOT NULL, so a chunked row stores this marker instead of its bytes.
const CHUNK_MARKER = Buffer.from('\x00RISUCHUNKED\x00', 'binary');
const DEFAULT_THRESHOLD = 16 * 1024 * 1024;

// The kv table must already exist; db.js owns its schema.
function createChunkStore(db, opts = {}) {
    const threshold = opts.threshold ?? DEFAULT_THRESHOLD;

    db.exec(`
        -- content-addressed chunks
        CREATE TABLE IF NOT EXISTS bones (
            hash TEXT PRIMARY KEY,
            data BLOB NOT NULL,
            codec INTEGER NOT NULL DEFAULT 0
        );
        -- ordered chunk list that reassembles one chunked kv value
        CREATE TABLE IF NOT EXISTS skeletons (
            manifest_key TEXT NOT NULL,
            seq          INTEGER NOT NULL,
            hash         TEXT NOT NULL,
            PRIMARY KEY (manifest_key, seq)
        );
        CREATE INDEX IF NOT EXISTS idx_skeletons_hash ON skeletons(hash);
        -- cached logical size of each chunked value
        CREATE TABLE IF NOT EXISTS skeleton_sizes (
            manifest_key TEXT PRIMARY KEY,
            logical_bytes INTEGER NOT NULL
        );
        -- single-row totals for the whole chunk store
        CREATE TABLE IF NOT EXISTS ossuary_stats (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            chunk_count INTEGER NOT NULL,
            chunk_bytes INTEGER NOT NULL,
            reclaimable_bytes INTEGER NOT NULL,
            reclaimable_dirty INTEGER NOT NULL
        );
        INSERT OR IGNORE INTO ossuary_stats(
            id, chunk_count, chunk_bytes, reclaimable_bytes, reclaimable_dirty
        ) SELECT
            1, COUNT(*), COALESCE(SUM(LENGTH(data)), 0), 0, 1
        FROM bones;
    `);

    const sql = db.createTagStore();
    const markReclaimableDirty = () => sql.run`UPDATE ossuary_stats SET reclaimable_dirty = 1 WHERE id = 1`;
    const cacheSize = (key, bytes) => sql.run`
      INSERT INTO skeleton_sizes(manifest_key, logical_bytes) VALUES (${key}, ${bytes})
      ON CONFLICT(manifest_key) DO UPDATE SET logical_bytes = excluded.logical_bytes
    `;
    const rowInfo = key => sql.get`
      SELECT value = ${CHUNK_MARKER} AS chunked, LENGTH(value) AS bytes FROM kv WHERE key = ${key}
    `;

    // Most snapshot chunks already exist and are ignored on insert, so only new ones are compressed.
    function prepareChunk({ hash, data }) {
        const stored = sql.get`SELECT 1 AS hit FROM bones WHERE hash = ${hash}`;
        return stored ? { hash, data, codec: CODEC_RAW } : { hash, ...encodeChunk(data) };
    }

    function prepareValue(value) {
        const buffer = Buffer.from(value);
        return buffer.length <= threshold
            ? { raw: buffer, chunks: null, logicalSize: buffer.length }
            : { raw: null, chunks: cdcSplit(buffer).map(prepareChunk), logicalSize: buffer.length };
    }

    // Superseded chunks are left for gc(), never deleted on the save path.
    function putPreparedValue(key, prepared) {
        withTransaction(db, () => {
            sql.run`DELETE FROM skeletons WHERE manifest_key = ${key}`;
            if (prepared.raw) {
                sql.run`DELETE FROM skeleton_sizes WHERE manifest_key = ${key}`;
            } else {
                prepared.chunks.forEach(({ hash, data, codec }, seq) => {
                    if (sql.run`INSERT OR IGNORE INTO bones (hash, data, codec) VALUES (${hash}, ${data}, ${codec})`.changes > 0) {
                        sql.run`UPDATE ossuary_stats
                          SET chunk_count = chunk_count + 1, chunk_bytes = chunk_bytes + ${data.length} WHERE id = 1`;
                    }
                    sql.run`INSERT INTO skeletons (manifest_key, seq, hash) VALUES (${key}, ${seq}, ${hash})`;
                });
                cacheSize(key, prepared.logicalSize);
            }
            sql.run`INSERT OR REPLACE INTO kv (key, value, updated_at)
              VALUES (${key}, ${prepared.raw ?? CHUNK_MARKER}, ${Date.now()})`;
            markReclaimableDirty();
        });
    }

    function putValue(key, value) {
        putPreparedValue(key, prepareValue(value));
    }

    function getValue(key) {
        const row = sql.get`SELECT value FROM kv WHERE key = ${key}`;
        if (!row) return null;
        if (!(row.value instanceof Uint8Array && CHUNK_MARKER.equals(row.value))) return toBuffer(row.value);
        const chunks = sql.all`
          SELECT c.data, c.codec FROM skeletons m LEFT JOIN bones c ON c.hash = m.hash
          WHERE m.manifest_key = ${key} ORDER BY m.seq
        `;
        // A raw value that equals the marker has no manifest rows; return it as-is.
        if (chunks.length === 0) return toBuffer(row.value);
        if (chunks.some(chunk => chunk.data === null)) throw new Error(`Chunked value ${key} is missing chunk data`);
        return Buffer.concat(chunks.map(decodeChunk));
    }

    function sizeValue(key) {
        const row = rowInfo(key);
        if (!row) return null;
        if (!row.chunked) return row.bytes;
        const cached = sql.get`SELECT logical_bytes AS n FROM skeleton_sizes WHERE manifest_key = ${key}`;
        if (cached) return cached.n;
        const size = getValue(key).length;
        cacheSize(key, size);
        return size;
    }

    // Physical value bytes retained by a set of keys. Every existing kv row is
    // counted once (a raw value in full, or CHUNK_MARKER for a chunked value),
    // then every distinct chunk payload referenced by those live marker-backed
    // manifests is counted once. This is the quota measure for a collection of
    // snapshots: shared chunks must not be charged once per snapshot.
    //
    // SQLite page/index/key overhead is intentionally outside this measure; it
    // is the exact sum of the persisted value payloads represented by the rows.
    // bytes counts shared chunks once; logicalBytes is what the values would take undeduplicated.
    function keySetUsage(keys) {
        if (!Array.isArray(keys)) throw new TypeError('keys must be an array');

        let bytes = 0;
        let logicalBytes = 0;
        const chunkSizes = new Map();
        for (const key of new Set(keys)) {
            const row = rowInfo(key);
            if (!row) continue;
            bytes += row.bytes;
            logicalBytes += row.chunked ? sizeValue(key) : row.bytes;
            if (!row.chunked) continue;
            for (const chunk of sql.iterate`
              SELECT m.hash, LENGTH(c.data) AS n FROM skeletons m JOIN bones c ON c.hash = m.hash
              WHERE m.manifest_key = ${key}
            `) chunkSizes.set(chunk.hash, chunk.n);
        }
        for (const size of chunkSizes.values()) bytes += size;
        return { bytes, logicalBytes };
    }

    // Referenced chunks are left for the next gc().
    function dropValue(key) {
        withTransaction(db, () => {
            sql.run`DELETE FROM skeletons WHERE manifest_key = ${key}`;
            sql.run`DELETE FROM skeleton_sizes WHERE manifest_key = ${key}`;
            sql.run`DELETE FROM kv WHERE key = ${key}`;
            markReclaimableDirty();
        });
    }

    // Prevent snapshot rotation from interleaving chunk deletion and the totals reset.
    function gc() {
        return withTransaction(db, () => {
            // A manifest without a live marker row would pin its chunks forever.
            sql.run`DELETE FROM skeletons WHERE NOT EXISTS (
              SELECT 1 FROM kv WHERE kv.key = skeletons.manifest_key AND kv.value = ${CHUNK_MARKER})`;
            sql.run`DELETE FROM skeleton_sizes WHERE NOT EXISTS (
              SELECT 1 FROM kv WHERE kv.key = skeleton_sizes.manifest_key AND kv.value = ${CHUNK_MARKER})`;
            // Rebuild the live set from skeletons every run instead of trusting a counter.
            const { changes } = sql.run`DELETE FROM bones WHERE hash NOT IN (SELECT hash FROM skeletons)`;
            sql.run`UPDATE ossuary_stats
              SET (chunk_count, chunk_bytes) = (SELECT COUNT(*), COALESCE(SUM(LENGTH(data)), 0) FROM bones),
                  reclaimable_bytes = 0, reclaimable_dirty = 0
              WHERE id = 1`;
            return changes;
        }, 'IMMEDIATE');
    }

    const selectStats = () => sql.get`
      SELECT chunk_count AS count, chunk_bytes AS bytes,
             reclaimable_bytes AS reclaimableBytes, reclaimable_dirty AS reclaimableDirty
      FROM ossuary_stats WHERE id = 1
    `;

    function reclaimableBytes() {
        const stats = selectStats();
        if (!stats.reclaimableDirty) return stats.reclaimableBytes;
        // Correlate on the kv key: `value IN (...)` full-scans every blob and blocks the event loop.
        const bytes = Number(sql.get`
          SELECT COALESCE(SUM(LENGTH(data)), 0) AS b FROM bones WHERE hash NOT IN
            (SELECT hash FROM skeletons mc
             WHERE EXISTS (SELECT 1 FROM kv WHERE kv.key = mc.manifest_key AND kv.value = ${CHUNK_MARKER}))
        `.b ?? 0);
        sql.run`UPDATE ossuary_stats SET reclaimable_bytes = ${bytes}, reclaimable_dirty = 0 WHERE id = 1`;
        return bytes;
    }

    return {
        putValue,
        prepareValue,
        putPreparedValue,
        getValue,
        sizeValue,
        keySetUsage,
        dropValue,
        gc,
        reclaimableBytes,
    };
}

export { createChunkStore, encodeChunk, CHUNK_MARKER };
