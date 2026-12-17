import { resolve, sep } from 'node:path'
import { expect, it } from 'vitest'
import * as database from './db.js'
import * as logs from './logs/logDatabases.js'
import * as generation from './revenant/persistence/connection.js'
import * as journal from './revenant/generationJournal.js'

it('keeps imported databases and journals outside the working save directory', () => {
  const saveDirectory = resolve('save')
  const paths = [
    ...[database.db, logs.requestDb, logs.systemDb, generation.db]
      .flatMap(db =>
        db
          .prepare('PRAGMA database_list')
          .all()
          .map(row => row.file),
      )
      .filter(Boolean),
    journal.generationJournalStore.revenantDir,
  ]

  for (const path of paths) {
    expect(path).not.toBe(saveDirectory)
    expect(path.startsWith(saveDirectory + sep)).toBe(false)
  }
})
