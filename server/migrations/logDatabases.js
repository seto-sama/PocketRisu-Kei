import fs from 'node:fs';
import path from 'node:path';
import { openDatabase, withTransaction } from '../sqlite.js';
import { columnNames, migrateSchema, renameColumn, renameTable } from './schema.js';
import { extractRequestModel } from '../logs/requestMetadata.js';
import { createScriptStore } from '../logs/requestScripts.js';
import { getRequestLogMaxBytes } from '../logs/requestLogLimits.js';
import { runFileMigration, recoverFileMigrations } from './fileMigration.js';

// Version 1 is the split-file layout runFileMigration builds from legacy log files.
const SPLIT_LAYOUT = () => {};

export function migrateSystemLogSchema(db) {
    migrateSchema(db, [SPLIT_LAYOUT], 'main', 'System log schema');
}

export function migrateRequestLogSchemas(db) {
    migrateSchema(db, [SPLIT_LAYOUT, db => {
        db.exec('DROP INDEX IF EXISTS idx_metadata_timestamp; DROP INDEX IF EXISTS idx_metadata_chat_timestamp');
        renameTable(db, 'metadata', 'requests');
        renameColumn(db, 'usage', 'job_id', 'komet_id');
    }], 'main', 'Request metadata schema');
    migrateSchema(db, [SPLIT_LAYOUT, db => {
        db.exec('DROP INDEX IF EXISTS request_script.idx_script_timestamp');
        renameTable(db, 'script', 'request_payloads', 'request_script');
    }], 'request_script', 'Request payload schema');
}

function withLegacyDatabase(directory, filename, migrate) {
    const filenamePath = path.join(directory, filename);
    if (!fs.existsSync(filenamePath)) return;
    using source = openDatabase(filenamePath, { readOnly: true });
    migrate(source);
}

// sourceNames maps a target column to its differently named legacy column.
function copyTable(source, sourceTable, target, targetTable, sourceNames = {}) {
    const sourceColumns = columnNames(source, sourceTable);
    if (sourceColumns.size === 0) return;
    const targetColumns = target.prepare('SELECT name, dflt_value FROM pragma_table_info(?)').all(targetTable);
    const names = targetColumns.map(column => column.name);
    const expressions = targetColumns.map(column => {
        const sourceName = sourceNames[column.name] ?? column.name;
        return sourceColumns.has(sourceName) ? sourceName : column.dflt_value ?? 'NULL';
    });
    const insert = target.prepare(`INSERT INTO ${targetTable} (${names.join(', ')})
        VALUES (${names.map(() => '?').join(', ')}) ON CONFLICT DO NOTHING`);
    for (const row of source.prepare(`SELECT ${expressions.map((expression, index) =>
        `${expression} AS ${names[index]}`).join(', ')} FROM ${sourceTable} ORDER BY rowid`).iterate()) {
        insert.run(...names.map(name => row[name]));
    }
}

// 2.0.2 kept payloads inline and never stored the model.
function migrateRequests(source, requestDb) {
    const scriptStore = createScriptStore(requestDb);
    const maxBytes = getRequestLogMaxBytes();
    const sourceColumns = columnNames(source, 'request_logs');
    if (sourceColumns.size === 0) return;
    const targetColumns = [...columnNames(requestDb, 'requests')];
    const insert = requestDb.prepare(`INSERT INTO requests (rowid, ${targetColumns.join(', ')})
        VALUES (${Array(targetColumns.length + 1).fill('?').join(', ')})`);
    const fields = targetColumns.map(name => `${sourceColumns.has(name) ? name : 'NULL'} AS ${name}`);
    for (const row of source.prepare(`SELECT rowid AS migration_rowid, ${fields.join(', ')}, body AS migration_body
        FROM request_logs ORDER BY rowid`).iterate()) {
        row.model = extractRequestModel(row.migration_body, row.url);
        insert.run(row.migration_rowid, ...targetColumns.map(name => row[name]));
    }
    for (const script of source.prepare(`SELECT id, body, header, response FROM request_logs
        ORDER BY timestamp DESC, rowid DESC`).iterate()) {
        // Skip an oversized entry without discarding other usable recent scripts.
        if (Buffer.byteLength(script.body) + Buffer.byteLength(script.header)
            + Buffer.byteLength(script.response) > maxBytes) continue;
        if (!scriptStore.upsert(script)) break;
    }
}

const LEGACY_USAGE_COLUMNS = { komet_id: 'job_id' };

function validateDatabase(db, schema = 'main') {
    const result = db.prepare(`PRAGMA ${schema}.quick_check`).get().quick_check;
    if (result !== 'ok') throw new Error(`Invalid migrated ${schema} database: ${result}`);
}

export function migrateLogDatabases({ saveDir, openSystemDatabase, openRequestDatabase }) {
    recoverFileMigrations(saveDir);

    if (fs.existsSync(path.join(saveDir, 'logs.db'))) {
        runFileMigration({
            saveDir, name: 'system-logs', sources: ['logs.db'], targets: ['system-logs.db'],
            build(tmp, origin) {
                using db = openSystemDatabase(tmp, 'DELETE');
                withTransaction(db, () => {
                    withLegacyDatabase(origin, 'logs.db', source => {
                        copyTable(source, 'logs', db, 'logs');
                        const sequence = source.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'logs'").get();
                        if (sequence) {
                            db.prepare("UPDATE sqlite_sequence SET seq = MAX(seq, ?) WHERE name = 'logs'").run(sequence.seq);
                            db.prepare("INSERT INTO sqlite_sequence (name, seq) SELECT 'logs', ? WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'logs')").run(sequence.seq);
                        }
                    });
                }, 'IMMEDIATE');
                validateDatabase(db);
            },
        });
    }

    const requestSources = ['request-logs.db', 'usage.db'];
    const requestTargets = ['request-metadata.db', 'request-script.db'];
    if (requestSources.some(filename => fs.existsSync(path.join(saveDir, filename)))) {
        runFileMigration({
            saveDir, name: 'request-logs', sources: requestSources, targets: requestTargets,
            build(tmp, origin) {
                using db = openRequestDatabase(tmp, 'DELETE');
                withTransaction(db, () => {
                    withLegacyDatabase(origin, 'request-logs.db', source => migrateRequests(source, db));
                    withLegacyDatabase(origin, 'usage.db', source =>
                        copyTable(source, 'generation_usage', db, 'usage', LEGACY_USAGE_COLUMNS));
                }, 'IMMEDIATE');
                validateDatabase(db);
                validateDatabase(db, 'request_script');
            },
        });
    }
}
