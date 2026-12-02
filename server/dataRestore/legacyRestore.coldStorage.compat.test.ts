/**
 * Cold storage compatibility tests.
 *
 * Tests the one-time migration path: upstream backup with cold storage
 * characters and plugin storage → local import → ordinary data → portable export.
 */
import { describe, test, expect, afterAll } from 'vitest'
import { encode as encodeMessagePack } from 'msgpackr'
import { spawnServer, type ServerHandle } from '../testSupport/compat/spawnServer.js'
import { createClient } from '../testSupport/compat/client.js'
import { createSeedBackup } from '../testSupport/compat/seed.js'
import { decodeRisuDat, normalizeBackup } from '../testSupport/compat/normalize.js'
import { decodeBackup } from '../testSupport/compat/decode.js'
import { encodeBackup } from '../testSupport/compat/encode.js'

const servers: ServerHandle[] = []
afterAll(async () => {
  await Promise.allSettled(servers.map(s => s.cleanup()))
})

test('imports a plugin index and exports ordinary values for Original and PocketRisu', async () => {
  const srv = await spawnServer()
  servers.push(srv)
  const client = await createClient(srv.port, srv.password)
  const entries = decodeBackup(createSeedBackup())
  const databaseEntry = entries.find(entry => entry.name === 'database.risudat')!
  const database = decodeRisuDat(databaseEntry.data)
  database.pluginCustomStorage = { _coldpluginIndex: '11111111-1111-4111-8111-111111111111', inline: 'kept' }
  databaseEntry.data = Buffer.concat([databaseEntry.data.subarray(0, 11), Buffer.from(encodeMessagePack(database))])
  const index = {
    type: 'risu-plugin-storage-index', version: 1, trash: [],
    entries: [
      { k: 'flag', s: 'false' },
      { k: 'large', l: '22222222-2222-4222-8222-222222222222' },
      { k: 'missing', l: '33333333-3333-4333-8333-333333333333' },
    ],
  }
  entries.push(
    { name: 'coldstorage_11111111-1111-4111-8111-111111111111.json', data: Buffer.from(JSON.stringify(index)) },
    { name: 'coldstorage_22222222-2222-4222-8222-222222222222.json', data: Buffer.from(JSON.stringify({ text: 'restored' })) },
  )
  expect(await client.importBackup(encodeBackup(entries))).toMatchObject({
    ok: true, coldStorageFailed: 0, pluginStorageColdFailed: 1,
  })

  for (const target of ['pocketrisu', 'upstream']) {
    const response = await client.fetch(`/api/backup/export?target=${target}`)
    expect(response.status).toBe(200)
    const exported = decodeBackup(Buffer.from(await response.arrayBuffer()))
    expect(exported.some(entry => entry.name.startsWith('coldstorage'))).toBe(false)
    expect(decodeRisuDat(exported.find(entry => entry.name === 'database.risudat')!.data).pluginCustomStorage)
      .toEqual({ inline: 'kept', flag: false, large: { text: 'restored' } })
  }
})

describe('character cold storage migration', () => {

  test('restores cold storage character from upstream backup', async () => {
    const srv = await spawnServer()
    servers.push(srv)
    const client = await createClient(srv.port, srv.password)

    // Build a backup with one normal char + one cold storage char
    const fullCharData = {
      character: {
        name: 'ColdChar',
        chaId: 'cold-char-cs-key-1',
        image: '',
        type: 'character',
        desc: 'A restored character',
        firstMessage: 'Hello from cold storage!',
        chats: [{
          message: [{ role: 'char', data: 'Hello from cold storage!' }],
          note: '', name: 'Chat 1', localLore: [],
        }],
        chatPage: 0,
        firstMsgIndex: -1,
        notes: '', emotionImages: [], bias: [], globalLore: [],
        viewScreen: 'none', sdData: [], utilityBot: false,
        customscript: [], triggerscript: [],
        exampleMessage: '', creatorNotes: '', systemPrompt: '',
        postHistoryInstructions: '', alternateGreetings: [],
        tags: [], creator: '', characterVersion: '',
        personality: '', scenario: '', replaceGlobalNote: '',
        additionalText: '', chatFolders: [],
      },
    }

    const seed = createSeedBackup({
      characterCount: 1,
      coldStorageCharacters: [
        { name: 'ColdChar', coldKey: 'cs-key-1', fullData: fullCharData },
      ],
    })

    const result = await client.importBackup(seed)
    expect(result.ok).toBe(true)
    expect(result.coldStorageFailed ?? 0).toBe(0)

    // Export and verify the cold storage character was restored
    const exportBin = await client.exportBackup()
    const { normalized } = normalizeBackup(exportBin)

    const coldChar = normalized.characters.find(c => c.chaId === 'cold-char-cs-key-1')
    expect(coldChar).toBeDefined()
    expect(coldChar!.name).toBe('ColdChar')
    // Should have the restored chat, not the stub placeholder
    expect(coldChar!.messageCounts[0]).toBeGreaterThan(0)
    expect(coldChar!.firstMessages[0]).toBe('Hello from cold storage!')
  })

  test('promotes failed cold storage character to blank with recovery info', async () => {
    const srv = await spawnServer()
    servers.push(srv)
    const client = await createClient(srv.port, srv.password)

    // Build a backup with a cold storage stub but NO corresponding KV entry
    const seed = createSeedBackup({
      characterCount: 1,
      coldStorageCharacters: [
        { name: 'BrokenChar', coldKey: 'missing-key', fullData: null },
      ],
    })

    const result = await client.importBackup(seed)
    expect(result.ok).toBe(true)
    expect(result.coldStorageFailed).toBe(1)

    // Export and verify the character was promoted to blank (not deleted)
    const exportBin = await client.exportBackup()
    const { raw } = normalizeBackup(exportBin)
    const chars = raw.characters as any[]

    const brokenChar = chars.find((c: any) => c.chaId === 'cold-char-missing-key')
    expect(brokenChar).toBeDefined()
    expect(brokenChar.name).toBe('BrokenChar')
    // coldstorage field should be gone
    expect(brokenChar.coldstorage).toBeUndefined()
    // desc should contain recovery key
    expect(brokenChar.desc).toContain('missing-key')
    expect(brokenChar.desc).toContain('Cold storage restore failed')
    // firstMsgIndex should be -1 (safe default)
    expect(brokenChar.firstMsgIndex).toBe(-1)
    // Should have valid structure (not crash-prone stub)
    expect(Array.isArray(brokenChar.globalLore)).toBe(true)
    expect(Array.isArray(brokenChar.bias)).toBe(true)
  })

})
