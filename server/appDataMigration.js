import { withTransaction } from './sqlite.js';
import crypto from 'node:crypto';

const LEGACY_DATABASE_KEY = 'database/database.bin';

function sha256(value) {
    return crypto.createHash('sha256').update(value).digest('hex');
}

function sortedJsonValue(value, ancestors = new Set()) {
    if (value === null || typeof value !== 'object') return value;
    if (ancestors.has(value)) {
        throw new TypeError('Database projection contains a circular reference');
    }

    ancestors.add(value);
    try {
        if (Array.isArray(value)) {
            return value.map(item => sortedJsonValue(item, ancestors));
        }
        const result = {};
        for (const key of Object.keys(value).sort()) {
            result[key] = sortedJsonValue(value[key], ancestors);
        }
        return result;
    } finally {
        ancestors.delete(value);
    }
}

// Ignores object key order but keeps array order and missing/null/false/0/'' distinctions.
function semanticProjectionHash(value) {
    const serialized = JSON.stringify(sortedJsonValue(value));
    if (serialized === undefined) {
        throw new TypeError('Database projection is not JSON serializable');
    }
    return sha256(Buffer.from(serialized));
}

// 2.0.2 kept the whole database as one kv blob; relational rows always win over a leftover copy.
async function migrateLegacyDatabaseBlob({
    db,
    appDataStore,
    kvGet,
    kvSetChunked,
    kvDel,
    decodeLegacyBlob,
    normalizeProjection,
}) {
    const stored = kvGet(LEGACY_DATABASE_KEY);
    if (!stored) return;
    if (!appDataStore.getState().initialized) {
        const blob = Buffer.from(stored);
        // Keep the exact pre-relational bytes for recovery.
        const backupKey = `migration-backup/pre-relational-${sha256(blob).slice(0, 16)}.bin`;
        if (!kvGet(backupKey)) kvSetChunked(backupKey, blob);

        const projection = normalizeProjection(await decodeLegacyBlob(new Uint8Array(blob)));
        const expectedHash = semanticProjectionHash(projection);
        withTransaction(db, () => {
            appDataStore.replaceFromProjection(projection, {
                expectedRevision: appDataStore.getState().revision,
            });
            const installed = normalizeProjection(appDataStore.exportProjection({ includeMessages: true }));
            if (semanticProjectionHash(installed) !== expectedHash) {
                throw new Error('Relational app data did not match the legacy database blob');
            }
        });
    }
    kvDel(LEGACY_DATABASE_KEY);
}

function runOnce(db, migrationKey, migrate) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS data_migrations (
        migration_key TEXT PRIMARY KEY,
        completed_at  INTEGER NOT NULL
      )
    `);
    withTransaction(db, () => {
        if (db.prepare('SELECT 1 FROM data_migrations WHERE migration_key = ?').get(migrationKey)) return;
        migrate();
        db.prepare('INSERT INTO data_migrations (migration_key, completed_at) VALUES (?, ?)')
            .run(migrationKey, Date.now());
    });
}

export { migrateLegacyDatabaseBlob, runOnce };
