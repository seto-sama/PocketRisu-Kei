import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createGenerationJournalStore } from './generationJournal.js'

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function makeStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'revenant-journal-'))
  tempDirs.push(dir)
  return createGenerationJournalStore({ revenantDir: path.join(dir, 'revenant') })
}

describe('generation journal store', () => {
  it('appends provider bytes and replays from a byte offset', async () => {
    const store = makeStore()
    const journalPath = store.create('workflow-1', 'job-1')
    const writer = store.openWriter('workflow-1', 'job-1')
    writer.write(Buffer.from('provider-'))
    writer.end(Buffer.from('bytes'))
    await new Promise<void>((resolve, reject) => {
      writer.once('close', resolve)
      writer.once('error', reject)
    })
    expect(journalPath).toContain(path.join('workflow-1', 'job-1.journal'))
    expect(store.size('workflow-1', 'job-1')).toBe(14)
    expect(store.readAll('workflow-1', 'job-1').toString()).toBe('provider-bytes')
    const replay = await store.readChunk('workflow-1', 'job-1', 9)
    expect(replay.offset).toBe(9)
    expect(replay.bytes.toString()).toBe('bytes')
  })
})
