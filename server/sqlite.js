import { DatabaseSync } from 'node:sqlite';

const SQLITE_BUSY = 5;
const SQLITE_CONSTRAINT_PRIMARYKEY = 1555;
const SQLITE_CONSTRAINT_UNIQUE = 2067;

let savepointSequence = 0;

// Limit retained WAL size after checkpoints so one-time growth does not persist.
const WAL_SIZE_LIMIT = 64 * 1024 * 1024;

function openDatabase(location, options) {
    const db = new DatabaseSync(location, { timeout: 5000, ...options });
    db.function('text_fold', { deterministic: true }, value => typeof value === 'string' ? value.toLowerCase() : value);
    return db;
}

function textSearchNeedle(query) {
    return typeof query === 'string' ? query.trim().toLowerCase() : '';
}

// Bind the already-folded textSearchNeedle() value; a raw query would break case-insensitive matching.
function textSearchCondition(columns) {
    return `instr(text_fold(concat_ws(char(31), ${columns.join(', ')})), ?) > 0`;
}

function walPragmas(schema = 'main', synchronous = 'NORMAL') {
    return `PRAGMA ${schema}.journal_mode = WAL;
        PRAGMA ${schema}.synchronous = ${synchronous};
        PRAGMA ${schema}.journal_size_limit = ${WAL_SIZE_LIMIT};`;
}

function withTransaction(db, fn, mode = 'DEFERRED') {
    const savepoint = db.isTransaction ? `tx_${++savepointSequence}` : null;
    db.exec(savepoint ? `SAVEPOINT ${savepoint}` : `BEGIN ${mode}`);
    try {
        const result = fn();
        if (typeof result?.then === 'function') throw new TypeError('SQLite transactions must be synchronous');
        db.exec(savepoint ? `RELEASE ${savepoint}` : 'COMMIT');
        return result;
    } catch (error) {
        try {
            if (savepoint) db.exec(`ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`);
            else if (db.isTransaction) db.exec('ROLLBACK');
        } catch {}
        throw error;
    }
}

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

function checkpointDatabase(db, mode, schema = 'main') {
    return db.prepare(`PRAGMA ${schema}.wal_checkpoint(${mode})`).get();
}

// Attached databases need separate checkpoints.
function checkpointDatabases(files, mode) {
    const failures = [];
    for (const { db, schema } of files) {
        try {
            if (checkpointDatabase(db, mode, schema).busy) {
                failures.push({ location: db.location(schema), error: new Error('blocked by an open reader') });
            }
        } catch (error) { failures.push({ location: db.location(schema), error }); }
    }
    return failures;
}

function vacuumDatabase(db, schema = 'main') {
    // Use disk-backed temporary storage to limit RAM use during large VACUUMs.
    const previous = db.prepare('PRAGMA temp_store').get().temp_store;
    db.exec('PRAGMA temp_store = FILE');
    try { db.exec(`VACUUM ${schema}`); }
    finally { db.exec(`PRAGMA temp_store = ${previous}`); }
}

// migrations[i] upgrades user_version i to i + 1; steps must tolerate a fresh file.
function migrateSchema(db, migrations, schema = 'main') {
    const current = db.prepare(`PRAGMA ${schema}.user_version`).get().user_version;
    for (let version = current; version < migrations.length; version++) {
        withTransaction(db, () => {
            migrations[version](db);
            db.exec(`PRAGMA ${schema}.user_version = ${version + 1}`);
        }, 'IMMEDIATE');
    }
}

function toBuffer(value) {
    return value instanceof Uint8Array && !Buffer.isBuffer(value)
        ? Buffer.from(value.buffer, value.byteOffset, value.byteLength)
        : value;
}

function isBusyError(error) {
    return error?.code === 'ERR_SQLITE_ERROR' && (error.errcode & 0xff) === SQLITE_BUSY;
}

function isUniqueConstraintError(error) {
    return error?.code === 'ERR_SQLITE_ERROR'
        && (error.errcode === SQLITE_CONSTRAINT_UNIQUE || error.errcode === SQLITE_CONSTRAINT_PRIMARYKEY);
}

export {
    openDatabase, textSearchNeedle, textSearchCondition, walPragmas, checkpointDatabase, checkpointDatabases, vacuumDatabase, withTransaction, columnNames, tableExists, renameTable, renameColumn, migrateSchema,
    toBuffer, isBusyError, isUniqueConstraintError,
};
