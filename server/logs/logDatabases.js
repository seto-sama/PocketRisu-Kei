import { openDatabase, walPragmas } from '../sqlite.js';
import { migrateLogDatabases, migrateSystemLogSchema, migrateRequestLogSchemas } from '../migrations/logDatabases.js';
import fs from 'node:fs';
import path from 'node:path';
import { createScriptStore } from './requestScripts.js';
import { scheduleMigrationCleanup } from '../migrations/fileMigration.js';
import { getSaveDir } from '../saveDir.js';

const saveDir = getSaveDir();
fs.mkdirSync(saveDir, { recursive: true });

function journalPragmas(journalMode, schema = 'main') {
    return journalMode === 'WAL'
        ? walPragmas(schema)
        : `PRAGMA ${schema}.journal_mode = ${journalMode}; PRAGMA ${schema}.synchronous = FULL;`;
}

function openLogDatabase(directory, filename, journalMode, initialize) {
    const db = openDatabase(path.join(directory, filename));
    try {
        db.exec(journalPragmas(journalMode));
        initialize(db);
        return db;
    } catch (error) {
        db.close();
        throw error;
    }
}

function openSystemDatabase(directory, journalMode = 'WAL') {
    return openLogDatabase(directory, 'system-logs.db', journalMode, db => {
        migrateSystemLogSchema(db);
        db.exec(`
            CREATE TABLE IF NOT EXISTS logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp INTEGER NOT NULL, level TEXT NOT NULL, origin TEXT NOT NULL,
                message TEXT NOT NULL, description TEXT, source TEXT,
                count INTEGER NOT NULL DEFAULT 1, platform TEXT, client_id TEXT, user_agent TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_logs_timestamp ON logs(timestamp DESC);
            CREATE INDEX IF NOT EXISTS idx_logs_level ON logs(level);
        `);
    });
}

function openRequestDatabase(directory, journalMode = 'WAL') {
    return openLogDatabase(directory, 'request-metadata.db', journalMode, db => {
        db.prepare('ATTACH DATABASE ? AS request_script').run(path.join(directory, 'request-script.db'));
        db.exec(`PRAGMA request_script.auto_vacuum = FULL; ${journalPragmas(journalMode, 'request_script')}`);
        // The view is rebuilt below so it never blocks a schema change.
        db.exec('DROP VIEW IF EXISTS reported_usage');
        migrateRequestLogSchemas(db);
        db.exec(`
            CREATE TABLE IF NOT EXISTS requests (
                id TEXT PRIMARY KEY, timestamp INTEGER NOT NULL, date TEXT NOT NULL, url TEXT NOT NULL,
                success INTEGER NOT NULL, response_type TEXT, chat_id TEXT, status INTEGER,
                client_id TEXT, platform TEXT, duration_ms INTEGER, model TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_requests_timestamp ON requests(timestamp DESC);
            CREATE INDEX IF NOT EXISTS idx_requests_chat_timestamp ON requests(chat_id, timestamp DESC);
            CREATE TABLE IF NOT EXISTS usage (
                komet_id TEXT PRIMARY KEY, timestamp INTEGER NOT NULL, chat_id TEXT, provider TEXT, model TEXT,
                prompt_tokens INTEGER, completion_tokens INTEGER, total_tokens INTEGER, cached_tokens INTEGER,
                cache_read_tokens INTEGER, cache_creation_tokens INTEGER, reasoning_tokens INTEGER,
                service_tier TEXT, gateway_cost REAL, usage_json TEXT NOT NULL DEFAULT '[]'
            );
            CREATE INDEX IF NOT EXISTS idx_usage_timestamp ON usage(timestamp DESC);
            -- Rows without reported values are kept but never listed; seq exposes rowid for stable order.
            CREATE VIEW reported_usage AS
                SELECT rowid AS seq, * FROM usage
                WHERE COALESCE(prompt_tokens, completion_tokens, total_tokens, cached_tokens,
                    cache_read_tokens, cache_creation_tokens, reasoning_tokens, gateway_cost) IS NOT NULL;
            CREATE TABLE IF NOT EXISTS thought_signatures (
                response_id TEXT PRIMARY KEY, adapter_kind TEXT NOT NULL, model TEXT NOT NULL,
                created_at INTEGER NOT NULL, turns_json TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_thought_signatures_created_at ON thought_signatures(created_at DESC);
            CREATE TABLE IF NOT EXISTS request_script.request_payloads (
                id TEXT PRIMARY KEY, timestamp INTEGER NOT NULL,
                body TEXT NOT NULL, header TEXT NOT NULL, response TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS request_script.idx_request_payloads_timestamp ON request_payloads(timestamp);
        `);
    });
}

migrateLogDatabases({ saveDir, openSystemDatabase, openRequestDatabase });

const systemDb = openSystemDatabase(saveDir);
const requestDb = openRequestDatabase(saveDir);
const scriptStore = createScriptStore(requestDb);
scheduleMigrationCleanup(saveDir);

export { systemDb, requestDb, scriptStore };
