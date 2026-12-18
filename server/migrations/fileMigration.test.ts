import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { runFileMigration } from './fileMigration.js'

it('keeps migrated files when removing the sources fails halfway and is retried', () => {
  const saveDir = mkdtempSync(join(tmpdir(), 'risu-file-migration-'))
  const migrate = () =>
    runFileMigration({
      saveDir,
      name: 'sample',
      sources: ['first.db', 'second.db'],
      targets: ['merged.db'],
      build: tmp => writeFileSync(join(tmp, 'merged.db'), readFileSync(join(saveDir, 'first.db'))),
    })
  try {
    writeFileSync(join(saveDir, 'first.db'), 'first')
    // rmSync refuses a directory, like a file another program holds open.
    mkdirSync(join(saveDir, 'second.db'))
    expect(migrate).toThrow()
    expect(readdirSync(saveDir)).not.toContain('first.db')
    rmSync(join(saveDir, 'second.db'), { recursive: true })
    writeFileSync(join(saveDir, 'second.db'), 'second')
    migrate()
    expect(readFileSync(join(saveDir, 'merged.db'), 'utf8')).toBe('first')
    expect(readdirSync(saveDir).sort()).toEqual(['merged.db', 'migration'])
  } finally {
    rmSync(saveDir, { recursive: true, force: true })
  }
})
