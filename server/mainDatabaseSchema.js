import fs from 'node:fs';
import path from 'node:path';
import { columnNames, migrateSchema, renameTable, tableExists, toBuffer } from './sqlite.js';
import { encodeChunk } from './chunkStore.js';

// The 2.1.x upgrade also builds this table, so later columns must be added only when missing.
const PLUGIN_STORAGE_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS plugin_storage (
    namespace TEXT NOT NULL CHECK (namespace IN ('includedInSave', 'localStorage', 'localForage')),
    storage_key TEXT NOT NULL,
    payload BLOB NOT NULL,
    revision INTEGER NOT NULL,
    owner TEXT,
    PRIMARY KEY (namespace, storage_key)
  )
`;

const TABLE_RENAMES = [
    ['chunks', 'bones'],
    ['manifest_chunks', 'skeletons'],
    ['chunk_value_sizes', 'skeleton_sizes'],
    ['chunk_store_stats', 'ossuary_stats'],
    ['kei_clipboard', 'keiboard'],
    ['app_characters', 'characters'],
    ['app_chats', 'chats'],
    ['app_messages', 'messages'],
    ['app_presets', 'presets'],
    ['app_modules', 'modules'],
    ['app_plugins', 'plugins'],
    ['app_personas', 'personas'],
    ['app_plugin_storage', 'plugin_storage'],
    ['app_root_fields', 'root_fields'],
    ['app_data_state', 'data_state'],
];

const OBSOLETE_SAVE_FILES = ['.migrated_to_sqlite', '__backup_path', '__instance_id', 'inlays/.migrated_to_fs'];
const OBSOLETE_KV_PREFIXES = ['remotes/', 'inlay/', 'inlay_info/', 'inlay_thumb/'];

// Converges every supported release layout (2.0.2, 2.1.7, 2.2.1, 2.3.0).
function convergeReleasedSchema(db) {
    const saveDir = db.location() && path.dirname(db.location());
    if (saveDir) for (const name of OBSOLETE_SAVE_FILES) fs.rmSync(path.join(saveDir, name), { force: true });
    if (tableExists(db, 'kv')) {
        db.exec("DELETE FROM kv WHERE key = 'migration/disable-remote-saving'");
        const deletePrefix = db.prepare("DELETE FROM kv WHERE substr(key, 1, length(?)) = ?");
        for (const prefix of OBSOLETE_KV_PREFIXES) deletePrefix.run(prefix, prefix);
    }
    db.exec('DROP TABLE IF EXISTS app_data_migrations');
    // UNIQUE constraints cover chat/message order; chunk and clipboard stores recreate theirs under new names.
    db.exec(`
      DROP INDEX IF EXISTS app_chats_character_order;
      DROP INDEX IF EXISTS app_messages_chat_order;
      DROP INDEX IF EXISTS idx_manifest_hash;
      DROP INDEX IF EXISTS idx_kei_clipboard_created;
    `);

    const pluginStorageColumns = columnNames(db, 'app_plugin_storage');
    if (pluginStorageColumns.size && !pluginStorageColumns.has('namespace')) {
        db.exec(`
          ${PLUGIN_STORAGE_TABLE_SQL};
          INSERT INTO plugin_storage (namespace, storage_key, payload, revision)
            SELECT 'includedInSave', storage_key, payload, revision FROM app_plugin_storage;
          DROP TABLE app_plugin_storage;
        `);
    }

    if (tableExists(db, 'app_data_state')) {
        const stateColumns = columnNames(db, 'app_data_state');
        if (!stateColumns.has('metadata_revision')) {
            db.exec('ALTER TABLE app_data_state ADD COLUMN metadata_revision INTEGER NOT NULL DEFAULT 0');
        }
        if (stateColumns.has('schema_version')) db.exec('ALTER TABLE app_data_state DROP COLUMN schema_version');
    }

    for (const [from, to] of TABLE_RENAMES) renameTable(db, from, to);
    if (columnNames(db, 'ossuary_stats').has('chunk_count')) db.exec('ALTER TABLE ossuary_stats DROP COLUMN chunk_count');
    compressStoredChunks(db);
}

// New snapshots reuse existing chunks by hash, so unchanged content would stay uncompressed forever.
function compressStoredChunks(db) {
    const columns = columnNames(db, 'bones');
    if (!columns.size) return;
    if (!columns.has('codec')) db.exec('ALTER TABLE bones ADD COLUMN codec INTEGER NOT NULL DEFAULT 0');
    // Cache logical lengths before replacing raw chunk payloads.
    db.exec(`
      CREATE TABLE IF NOT EXISTS skeleton_sizes (manifest_key TEXT PRIMARY KEY, logical_bytes INTEGER NOT NULL);
      INSERT OR IGNORE INTO skeleton_sizes (manifest_key, logical_bytes)
      SELECT m.manifest_key, SUM(LENGTH(c.data)) FROM skeletons m JOIN bones c ON c.hash = m.hash
      GROUP BY m.manifest_key;
    `);
    // Process chunks in bounded batches to limit migration memory use.
    const page = db.prepare('SELECT rowid, data FROM bones WHERE codec = 0 AND rowid > ? ORDER BY rowid LIMIT 256');
    const write = db.prepare('UPDATE bones SET data = ?, codec = ? WHERE rowid = ?');
    for (let after = 0, rows; (rows = page.all(after)).length > 0; after = rows.at(-1).rowid) {
        for (const row of rows) {
            const { data, codec } = encodeChunk(toBuffer(row.data));
            if (codec) write.run(data, codec, row.rowid);
        }
    }
    if (tableExists(db, 'ossuary_stats')) {
        db.exec(`UPDATE ossuary_stats
          SET chunk_bytes = (SELECT COALESCE(SUM(LENGTH(data)), 0) FROM bones), reclaimable_dirty = 1 WHERE id = 1`);
    }
}

const MAIN_DATABASE_MIGRATIONS = [convergeReleasedSchema];

function migrateMainDatabase(db) {
    migrateSchema(db, MAIN_DATABASE_MIGRATIONS);
}

export { migrateMainDatabase, PLUGIN_STORAGE_TABLE_SQL };
