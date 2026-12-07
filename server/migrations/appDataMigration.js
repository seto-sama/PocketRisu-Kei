import { withTransaction } from '../sqlite.js';
import crypto from 'node:crypto';
import { createMigrationProgress } from './migrationProgress.js';

const LEGACY_DATABASE_KEY = 'database/database.bin';

function sha256(value) {
    return crypto.createHash('sha256').update(value).digest('hex');
}

function sortedJsonValue(value) {
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(sortedJsonValue);
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, sortedJsonValue(value[key])]));
}

// Ignores object key order but keeps array order and missing/null/false/0/'' distinctions.
function semanticProjectionHash(value) {
    return sha256(JSON.stringify(sortedJsonValue(value)));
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
        const progress = createMigrationProgress('Legacy database', 1);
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
        progress.advance();
        progress.finish();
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
