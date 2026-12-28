import { describe, test, expect, afterAll } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { spawnServer, type ServerHandle } from '../testSupport/compat/spawnServer.js'
import { createClient } from '../testSupport/compat/client.js'
import { normalizeBackup, fingerprintAssets } from '../testSupport/compat/normalize.js'

const FIXTURE_PATH = path.resolve(
  import.meta.dirname,
  '..',
  'testSupport',
  'fixtures',
  'upstream',
  'upstream-backup.bin',
)
// Pin the fixture that passed privacy/content review.
const REVIEWED_FIXTURE_SHA256 = '92d91f94903edecd892ab209ec94f10e86823df90963fbccfb9c7a7b21f1e9d4'
const servers: ServerHandle[] = []
afterAll(async () => {
  await Promise.allSettled(servers.map(s => s.cleanup()))
})

describe('upstream backup import', () => {
  test('characters, personas and assets survive import and re-export', async () => {
    const upstreamBin = readFileSync(FIXTURE_PATH)
    expect(createHash('sha256').update(upstreamBin).digest('hex')).toBe(REVIEWED_FIXTURE_SHA256)
    const before = normalizeBackup(upstreamBin).normalized
    expect(before).toMatchObject({ characterCount: 2, personaCount: 1 })
    expect(before.characters.map(character => character.chaId)).toEqual([
      'fixture-character-alpha',
      'fixture-character-beta',
    ])
    const beforeAssets = fingerprintAssets(upstreamBin)
    expect(beforeAssets).not.toHaveLength(0)
    const srv = await spawnServer()
    servers.push(srv)
    const client = await createClient(srv.port, srv.password)
    await client.importBackup(upstreamBin)
    const exported = await client.exportBackup()
    const after = normalizeBackup(exported).normalized
    expect(after.characterCount).toBe(before.characterCount)
    for (const { chaId, name, chatCount, firstMessages } of before.characters) {
      expect(after.characters.find(character => character.chaId === chaId)).toMatchObject({
        name,
        chatCount,
        firstMessages,
      })
    }
    expect(after.personaCount).toBe(before.personaCount)
    expect(fingerprintAssets(exported)).toEqual(beforeAssets)
  })
})
