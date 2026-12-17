import { describe, test, expect, afterAll } from 'vitest'
import path from 'node:path'
import { openDatabase } from './sqlite.js'
import { spawnServer, type ServerHandle } from './testSupport/compat/spawnServer.js'
import { createClient, type RisuClient } from './testSupport/compat/client.js'
import { encodeRisuSaveLegacy } from './testSupport/compat/encode.js'
import { createSeedBackup } from './testSupport/compat/seed.js'
import { normalizeBackup } from './testSupport/compat/normalize.js'

const servers: ServerHandle[] = []
afterAll(async () => {
  await Promise.allSettled(servers.map(s => s.cleanup()))
})

async function boot(): Promise<{ client: RisuClient; srv: ServerHandle }> {
  const srv = await spawnServer()
  servers.push(srv)
  const client = await createClient(srv.port, srv.password)
  return { client, srv }
}

function oversizedSeed(): Buffer {
  return createSeedBackup({ characterCount: 5, chatsPerCharacter: 2, messagesPerChat: 1000 })
}

function bigDbBlob(salt = ''): Buffer {
  const characters = Array.from({ length: 5 }, (_, ci) => ({
    name: `Char${ci}`,
    chaId: `c${ci}`,
    type: 'character',
    chatPage: 0,
    image: '',
    desc: 'x',
    firstMessage: 'hi',
    chats: [
      {
        id: `chat${ci}`,
        name: 'c',
        lastDate: 0,
        localLore: [],
        scriptstate: {},
        note: '',
        message: Array.from({ length: 2000 }, (_, mi) => ({
          role: mi % 2 ? 'char' : 'user',
          data: `msg ${mi} of char ${ci} ${salt} ${'x'.repeat(20)}`,
        })),
      },
    ],
  }))
  const database = {
    characters,
    apiType: 'openai',
    personas: [{ name: 'D', icon: '', personaPrompt: '' }],
    botPresets: [],
    botPresetsId: 0,
    selectedCharacter: 0,
  }
  return encodeRisuSaveLegacy(database)
}

async function exportedDatabaseContains(client: RisuClient, text: string): Promise<boolean> {
  const { raw } = normalizeBackup(await client.exportBackup())
  return JSON.stringify(raw).includes(text)
}

function expectNoLiveDatabaseBlob(srv: ServerHandle) {
  using db = openDatabase(path.join(srv.cwd, 'save', 'risuai.db'), { readOnly: true })
  expect(db.prepare("SELECT COUNT(*) AS n FROM kv WHERE key = 'database/database.bin'").get()).toEqual({ n: 0 })
}

describe('database backup round-trip and save-folder migration', () => {
  test('relational DB exports to standard .bin and round-trips into a fresh server', async () => {
    const { client } = await boot()
    await client.importBackup(oversizedSeed())

    const exported = await client.exportBackup()

    const { client: client2, srv: srv2 } = await boot()
    const r2 = await client2.importBackup(exported)
    expect(r2.ok).toBe(true)

    expectNoLiveDatabaseBlob(srv2)
    const charRes = await client2.fetch('/api/database/stats/characters')
    expect(charRes.status).toBe(200)
    const chars = await charRes.json()
    expect(chars.characters.length).toBeGreaterThanOrEqual(5)
  })

  test('2.0.2 KV database blob migrates chat data into relational storage', async () => {
    const srv = await spawnServer({
      seedSave: async saveDir => {
        using db = openDatabase(path.join(saveDir, 'risuai.db'))
        db.exec('CREATE TABLE kv (key TEXT PRIMARY KEY, value BLOB NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0)')
        db.prepare("INSERT INTO kv (key, value) VALUES ('database/database.bin', ?)").run(bigDbBlob('LEGACY-KV-BLOB'))
      },
    })
    servers.push(srv)
    const client = await createClient(srv.port, srv.password)

    expectNoLiveDatabaseBlob(srv)
    expect(await exportedDatabaseContains(client, 'LEGACY-KV-BLOB')).toBe(true)
  })
})
