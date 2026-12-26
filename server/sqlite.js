import { DatabaseSync } from 'node:sqlite'

const SQLITE_BUSY = 5
const SQLITE_CONSTRAINT_PRIMARYKEY = 1555
const SQLITE_CONSTRAINT_UNIQUE = 2067
let savepointSequence = 0

// Limit retained WAL size after checkpoints so one-time growth does not persist.
const WAL_SIZE_LIMIT = 64 * 1024 * 1024

function openDatabase(location, options) {
  const db = new DatabaseSync(location, { timeout: 5000, ...options })
  db.function('text_fold', { deterministic: true }, value => (typeof value === 'string' ? value.toLowerCase() : value))
  return db
}

function textSearchNeedle(query) {
  return typeof query === 'string' ? query.trim().toLowerCase() : ''
}

// Bind the already-folded textSearchNeedle() value; a raw query would break case-insensitive matching.
function textSearchCondition(columns) {
  return `instr(text_fold(concat_ws(char(31), ${columns.join(', ')})), ?) > 0`
}

function walPragmas(schema = 'main', synchronous = 'NORMAL') {
  return `PRAGMA ${schema}.journal_mode = WAL;
        PRAGMA ${schema}.synchronous = ${synchronous};
        PRAGMA ${schema}.journal_size_limit = ${WAL_SIZE_LIMIT};`
}

// Take the write lock up front: a deferred transaction that reads first fails if another connection commits before it writes.
function withTransaction(db, fn, mode = 'IMMEDIATE') {
  const savepoint = db.isTransaction ? `tx_${++savepointSequence}` : null
  db.exec(savepoint ? `SAVEPOINT ${savepoint}` : `BEGIN ${mode}`)
  try {
    const result = fn()
    if (typeof result?.then === 'function') throw new TypeError('SQLite transactions must be synchronous')
    db.exec(savepoint ? `RELEASE ${savepoint}` : 'COMMIT')
    return result
  } catch (error) {
    try {
      if (savepoint) db.exec(`ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`)
      else if (db.isTransaction) db.exec('ROLLBACK')
    } catch {}
    throw error
  }
}

function checkpointDatabase(db, mode, schema = 'main') {
  return db.prepare(`PRAGMA ${schema}.wal_checkpoint(${mode})`).get()
}

// Attached databases need separate checkpoints.
function checkpointDatabases(files, mode) {
  const failures = []
  for (const { db, schema } of files) {
    try {
      if (checkpointDatabase(db, mode, schema).busy) {
        failures.push({ location: db.location(schema), error: new Error('blocked by an open reader') })
      }
    } catch (error) {
      failures.push({ location: db.location(schema), error })
    }
  }
  return failures
}

function vacuumDatabase(db, schema = 'main') {
  // Use disk-backed temporary storage to limit RAM use during large VACUUMs.
  const previous = db.prepare('PRAGMA temp_store').get().temp_store
  db.exec('PRAGMA temp_store = FILE')
  try {
    db.exec(`VACUUM ${schema}`)
  } finally {
    db.exec(`PRAGMA temp_store = ${previous}`)
  }
}

function toBuffer(value) {
  return value instanceof Uint8Array && !Buffer.isBuffer(value)
    ? Buffer.from(value.buffer, value.byteOffset, value.byteLength)
    : value
}

function isBusyError(error) {
  return error?.code === 'ERR_SQLITE_ERROR' && (error.errcode & 0xff) === SQLITE_BUSY
}

function isUniqueConstraintError(error) {
  return (
    error?.code === 'ERR_SQLITE_ERROR' &&
    (error.errcode === SQLITE_CONSTRAINT_UNIQUE || error.errcode === SQLITE_CONSTRAINT_PRIMARYKEY)
  )
}

export {
  openDatabase,
  textSearchNeedle,
  textSearchCondition,
  walPragmas,
  checkpointDatabase,
  checkpointDatabases,
  vacuumDatabase,
  withTransaction,
  toBuffer,
  isBusyError,
  isUniqueConstraintError,
}
