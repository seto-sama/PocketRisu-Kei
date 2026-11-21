import { resolve, sep } from 'node:path'
import { createRequire } from 'node:module'
import { expect, it } from 'vitest'
import * as database from './db.js'
import * as logs from './logs/logDatabases.js'
import * as generation from './revenant/persistence/connection.js'
import * as journal from './revenant/generationJournal.js'

it('keeps imported databases and journals outside the working save directory', () => {
    const require = createRequire(import.meta.url)
    const saveDirectory = resolve('save')
    const paths = [
        ...[
            database.db, logs.requestDb, logs.systemDb, generation.db,
            require('./db.js').db,
            require('./logs/logDatabases.js').requestDb,
            require('./logs/logDatabases.js').systemDb,
            require('./revenant/persistence/connection.js').db,
        ]
            .flatMap(db => db.prepare('PRAGMA database_list').all().map(row => row.file))
            .filter(Boolean),
        journal.generationJournalStore.revenantDir,
        require('./revenant/generationJournal.js').generationJournalStore.revenantDir,
    ]

    for (const path of paths) {
        expect(path).not.toBe(saveDirectory)
        expect(path.startsWith(saveDirectory + sep)).toBe(false)
    }
})
