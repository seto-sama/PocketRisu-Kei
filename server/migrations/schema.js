import { withTransaction } from '../sqlite.js';
import { createMigrationProgress } from './migrationProgress.js';

function columnNames(db, table, schema = 'main') {
    return new Set(db.prepare('SELECT name FROM pragma_table_info(?, ?)').all(table, schema).map(column => column.name));
}

function tableExists(db, table, schema = 'main') {
    return Boolean(db.prepare(`SELECT 1 FROM ${schema}.sqlite_schema WHERE type = 'table' AND name = ?`).get(table));
}

function renameTable(db, from, to, schema = 'main') {
    if (tableExists(db, from, schema)) db.exec(`ALTER TABLE ${schema}."${from}" RENAME TO "${to}"`);
}

function renameColumn(db, table, from, to, schema = 'main') {
    if (columnNames(db, table, schema).has(from)) {
        db.exec(`ALTER TABLE ${schema}."${table}" RENAME COLUMN "${from}" TO "${to}"`);
    }
}

// migrations[i] upgrades user_version i to i + 1; steps must tolerate a fresh file.
function migrateSchema(db, migrations, schema = 'main', label = 'Database schema') {
    const current = db.prepare(`PRAGMA ${schema}.user_version`).get().user_version;
    if (current >= migrations.length) return;
    const progress = createMigrationProgress(label, migrations.length - current);
    for (let version = current; version < migrations.length; version++) {
        withTransaction(db, () => {
            migrations[version](db);
            db.exec(`PRAGMA ${schema}.user_version = ${version + 1}`);
        }, 'IMMEDIATE');
        progress.advance();
    }
    progress.finish();
}

export { columnNames, tableExists, renameTable, renameColumn, migrateSchema };
