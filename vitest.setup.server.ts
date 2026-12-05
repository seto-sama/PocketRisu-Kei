import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterAll } from 'vitest'
import { setSaveDir } from './server/saveDir.js'

const directory = mkdtempSync(join(tmpdir(), 'pocketrisu-server-tests-'))
const databases = new Set<DatabaseSync>()

function trackDatabases(store: { db?: DatabaseSync, requestDb?: DatabaseSync, systemDb?: DatabaseSync }) {
    for (const db of [store.db, store.requestDb, store.systemDb]) {
        if (db) databases.add(db)
    }
}

function cleanup() {
    for (const db of databases) {
        if (db.isOpen) db.close()
    }
    rmSync(directory, { recursive: true, force: true })
}

setSaveDir(directory)
const sqliteTmpdir = process.env.SQLITE_TMPDIR
try {
    trackDatabases(await import('./server/db.js'))
    trackDatabases(await import('./server/logs/logDatabases.js'))
    trackDatabases(await import('./server/revenant/persistence/connection.js'))
    await import('./server/revenant/generationJournal.js')
} catch (error) {
    cleanup()
    throw error
} finally {
    if (sqliteTmpdir === undefined) delete process.env.SQLITE_TMPDIR
    else process.env.SQLITE_TMPDIR = sqliteTmpdir
}

afterAll(cleanup)
