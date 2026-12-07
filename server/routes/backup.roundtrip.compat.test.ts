import { describe, test, expect, afterAll } from 'vitest'
import { encodeLocalPluginStorageValue } from '../../shared/localPluginStorageValue.mjs'
import path from 'node:path'
import { decode as decodeMessagePack, encode as encodeMessagePack } from 'msgpackr'
import { createEntityDelta } from '../../shared/entities.mjs'
import { spawnServer, type ServerHandle } from '../testSupport/compat/spawnServer.js'
import { createClient } from '../testSupport/compat/client.js'
import { createSeedBackup } from '../testSupport/compat/seed.js'
import { decodeRisuDat, normalizeBackup, fingerprintAssets } from '../testSupport/compat/normalize.js'
import { encodeBackup } from '../testSupport/compat/encode.js'
import { decodeBackup } from '../testSupport/compat/decode.js'

const servers: ServerHandle[] = []
afterAll(async () => {
  await Promise.allSettled(servers.map(s => s.cleanup()))
})

describe('server smoke', () => {
  test('backup path config rejects app-managed dirs and records safe custom dirs', async () => {
    const srv = await spawnServer()
    servers.push(srv)
    const client = await createClient(srv.port, srv.password)

    const pathInfoRes = await client.fetch('/api/backup/server/path')
    expect(pathInfoRes.status).toBe(200)
    const pathInfo = await pathInfoRes.json() as { default: string }
    const serverRoot = path.dirname(pathInfo.default)

    const managedPath = path.join(serverRoot, 'server', 'backups')
    const managedRes = await client.fetch('/api/backup/server/path', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: managedPath }),
    })
    expect(managedRes.status).toBe(400)
    const managedBody = await managedRes.json() as { error?: string }
    expect(managedBody.error).toContain('PocketRisu Kei app files')

    const safePath = path.join(serverRoot, 'data', 'backups')
    const safeRes = await client.fetch('/api/backup/server/path', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: safePath }),
    })
    expect(safeRes.status).toBe(200)
    const safeBody = await safeRes.json() as { path: string; isDefault: boolean }
    expect(safeBody.path).toBe(safePath)
    expect(safeBody.isDefault).toBe(false)
  })
})

describe('backup round-trip', () => {
  test('round-trip preserves core database', async () => {
    const srvA = await spawnServer()
    servers.push(srvA)
    const clientA = await createClient(srvA.port, srvA.password)

    const seed = createSeedBackup({ characterCount: 2, chatsPerCharacter: 2, messagesPerChat: 3 })
    const importResult = await clientA.importBackup(seed)
    expect(importResult.ok).toBe(true)

    const exportA = await clientA.exportBackup()
    expect(exportA.length).toBeGreaterThan(0)

    const srvB = await spawnServer()
    servers.push(srvB)
    const clientB = await createClient(srvB.port, srvB.password)

    const importB = await clientB.importBackup(exportA)
    expect(importB.ok).toBe(true)

    const exportB = await clientB.exportBackup()

    const normA = normalizeBackup(exportA)
    const normB = normalizeBackup(exportB)

    expect(normB.normalized.characterCount).toBe(normA.normalized.characterCount)
    expect(normB.normalized.characters).toEqual(normA.normalized.characters)
    expect(normB.normalized.personaCount).toBe(normA.normalized.personaCount)
    // Setting keys may gain defaults from the server, but seed keys must survive
    for (const key of normA.normalized.settingKeys) {
      expect(normB.normalized.settingKeys).toContain(key)
    }
    for (let i = 0; i < normA.normalized.characters.length; i++) {
      expect(normB.normalized.characters[i].firstMessages)
        .toEqual(normA.normalized.characters[i].firstMessages)
    }
  })

})

describe('asset round-trip', () => {
  test('asset count and payload survive import and re-export', async () => {
    const srv = await spawnServer()
    servers.push(srv)
    const client = await createClient(srv.port, srv.password)

    const seed = createSeedBackup({ characterCount: 2, includeAssets: true })
    const beforeFingerprints = fingerprintAssets(seed)
    expect(beforeFingerprints.length).toBe(2)

    await client.importBackup(seed)
    const exported = await client.exportBackup()
    const afterFingerprints = fingerprintAssets(exported)

    expect(afterFingerprints).toEqual(beforeFingerprints)
  })
})

describe('upstream-compatible backup export', () => {
  test('round-trips namespaced plugin storage in Kei backups and keeps upstream output included-only', async () => {
    const sourceServer = await spawnServer()
    const targetServer = await spawnServer()
    servers.push(sourceServer, targetServer)
    const source = await createClient(sourceServer.port, sourceServer.password)
    const target = await createClient(targetServer.port, targetServer.password)

    const includedPluginStorage = {
      'plugin-a/setting': '{"enabled":true}',
      'plugin-b/count': 3,
    }
    const encodedPluginEntries = [
      {
        name: `plugin-storage/localStorage/${Buffer.from('plugin-a/theme', 'utf-8').toString('base64url')}`,
        data: encodeMessagePack({ value: encodeMessagePack('dark'), owner: 'plugin-a' }),
      },
      {
        name: `plugin-storage/localForage/${Buffer.from('plugin-a/cache', 'utf-8').toString('base64url')}`,
        data: encodeMessagePack({
          value: await encodeLocalPluginStorageValue(Uint8Array.of(0, 1, 255)),
          owner: 'plugin-a',
        }),
      },
      {
        name: `plugin-storage/localStorage/${Buffer.from('plugin-a/image', 'utf-8').toString('base64url')}`,
        data: encodeMessagePack({
          value: encodeMessagePack('assets/plugin-reference.png'),
          owner: 'plugin-a',
        }),
      },
    ]
    const seeded = encodeBackup([
      ...decodeBackup(createSeedBackup()),
      {
        name: 'plugin-storage/_manifest',
        data: Buffer.from(JSON.stringify({ version: 1, namespaces: ['localStorage', 'localForage'] })),
      },
      ...encodedPluginEntries,
      { name: 'plugin-reference.png', data: Buffer.from('referenced image') },
    ])
    expect((await source.importBackup(seeded)).ok).toBe(true)

    const currentResponse = await source.fetch('/api/entities/bootstrap')
    expect(currentResponse.status).toBe(200)
    const current = await currentResponse.json() as { entries: Array<{ target: { kind: string }; value: any }> }
    const pluginStorageTarget = { kind: 'plugin-storage' }
    const currentPluginStorage = current.entries.find(entry => entry.target.kind === 'plugin-storage')?.value
    const storedPluginDatabase = await source.fetch('/api/entities/batch', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ operations: [{
        target: pluginStorageTarget,
        changes: createEntityDelta(currentPluginStorage, includedPluginStorage, pluginStorageTarget),
      }] }),
    })
    expect(storedPluginDatabase.status, await storedPluginDatabase.text()).toBe(200)

    const fullBackup = await source.exportBackup()
    const fullEntries = decodeBackup(fullBackup)
    const fullPluginEntries = fullEntries.filter(entry => entry.name.startsWith('plugin-storage/'))
    expect(fullPluginEntries.map(entry => entry.name)).toEqual(expect.arrayContaining([
      'plugin-storage/_manifest',
      ...encodedPluginEntries.map(entry => entry.name),
    ]))
    const localStorageData = decodeMessagePack(
      fullPluginEntries.find(entry => entry.name === encodedPluginEntries[0].name)!.data,
    ) as { value: Uint8Array; owner: string }
    expect(decodeMessagePack(localStorageData.value)).toBe('dark')
    expect(localStorageData.owner).toBe('plugin-a')
    expect(decodeRisuDat(fullEntries.find(entry => entry.name === 'database.risudat')!.data).pluginCustomStorage)
      .toEqual(includedPluginStorage)

    const invalidManifestBackup = encodeBackup([
      fullEntries.find(entry => entry.name === 'database.risudat')!,
      {
        name: 'plugin-storage/_manifest',
        data: Buffer.from(JSON.stringify({ version: 1, namespaces: ['localStorage'] })),
      },
    ])
    expect(await source.importBackup(invalidManifestBackup)).not.toHaveProperty('ok', true)
    const afterRejectedImport = decodeBackup(await source.exportBackup())
      .filter(entry => entry.name.startsWith('plugin-storage/'))
    expect(afterRejectedImport.map(entry => [entry.name, entry.data.toString('base64')]))
      .toEqual(fullPluginEntries.map(entry => [entry.name, entry.data.toString('base64')]))

    const settingsEntries = decodeBackup(Buffer.from(await (await source.fetch('/api/backup/export?mode=settings')).arrayBuffer()))
    expect(settingsEntries.map(entry => entry.name)).toContain('plugin-reference.png')
    expect(settingsEntries.some(entry => entry.name.startsWith('plugin-storage/'))).toBe(true)
    const estimate = await (await source.fetch('/api/backup/export/settings-estimate')).json()
    expect(estimate.pluginStorageBytes).toBe(settingsEntries
      .filter(entry => entry.name.startsWith('plugin-storage/'))
      .reduce((sum, entry) => sum + entry.data.length, 0))
    expect(estimate.baseAssets.bytes + estimate.moduleAssets.bytes).toBe(settingsEntries
      .filter(entry => entry.name !== 'database.risudat' && !entry.name.startsWith('plugin-storage/'))
      .reduce((sum, entry) => sum + entry.data.length, 0))
    const upstreamSettings = await source.fetch('/api/backup/export?mode=settings&target=upstream')
    expect(upstreamSettings.status).toBe(200)
    const upstreamSettingsEntries = decodeBackup(Buffer.from(await upstreamSettings.arrayBuffer()))
    expect(upstreamSettingsEntries.map(entry => entry.name)).not.toContain('plugin-reference.png')
    expect(upstreamSettingsEntries.some(entry => entry.name.startsWith('plugin-storage/'))).toBe(false)

    const partialEntries = decodeBackup(Buffer.from(await (await source.fetch('/api/backup/export?mode=partial')).arrayBuffer()))
    expect(partialEntries.map(entry => entry.name)).toContain('plugin-reference.png')
    expect(partialEntries.some(entry => entry.name.startsWith('plugin-storage/'))).toBe(false)

    expect((await target.importBackup(fullBackup)).ok).toBe(true)
    const targetEntries = decodeBackup(await target.exportBackup())
      .filter(entry => entry.name.startsWith('plugin-storage/'))
    expect(targetEntries.map(entry => [entry.name, entry.data.toString('base64')]))
      .toEqual(fullPluginEntries.map(entry => [entry.name, entry.data.toString('base64')]))

    const upstreamResponse = await source.fetch('/api/backup/export?target=upstream')
    expect(upstreamResponse.status).toBe(200)
    const upstreamEntries = decodeBackup(Buffer.from(await upstreamResponse.arrayBuffer()))
    expect(upstreamEntries.some(entry => entry.name.startsWith('plugin-storage/'))).toBe(false)
    expect(decodeRisuDat(upstreamEntries.find(entry => entry.name === 'database.risudat')!.data).pluginCustomStorage)
      .toEqual(includedPluginStorage)

    const saved = await source.fetch('/api/backup/server/save', { method: 'POST' })
    expect(saved.status).toBe(200)
    const saveEvents = (await saved.text()).trim().split('\n').map(line => JSON.parse(line))
    const savedFilename = saveEvents.find(event => event.type === 'done')?.filename
    expect(savedFilename).toBeTruthy()
    const removed = await source.fetch('/api/remove', {
      headers: { 'file-path': Buffer.from('assets/plugin-reference.png').toString('hex') },
    })
    expect(removed.status).toBe(200)
    const restoredAssets = await source.fetch('/api/backup/server/restore-assets', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ filename: savedFilename }),
    })
    expect(restoredAssets.status).toBe(200)
    const restoreEvents = (await restoredAssets.text()).trim().split('\n').map(line => JSON.parse(line))
    expect(restoreEvents.find(event => event.type === 'done')).toMatchObject({ assetsRestored: 1 })
    const restoredImage = await source.fetch('/api/read', {
      headers: { 'file-path': Buffer.from('assets/plugin-reference.png').toString('hex') },
    })
    expect(Buffer.from(await restoredImage.arrayBuffer())).toEqual(Buffer.from('referenced image'))
  })

  test('excludes PocketRisu-specific inlay namespaces while regular export preserves them', async () => {
    const srv = await spawnServer()
    servers.push(srv)
    const client = await createClient(srv.port, srv.password)

    const seed = Buffer.concat([
      createSeedBackup({ characterCount: 1 }),
      encodeBackup([
        { name: 'inlay/test-inlay.png', data: Buffer.from('fake-inlay-image') },
        {
          name: 'inlay_sidecar/test-inlay',
          data: Buffer.from(JSON.stringify({
            ext: 'png',
            name: 'test-inlay.png',
            type: 'image',
          })),
        },
        {
          name: 'inlay_meta/test-inlay',
          data: Buffer.from(JSON.stringify({
            createdAt: 1,
            updatedAt: 2,
            charId: 'test-char-0',
            chatId: 'chat-0-0',
          })),
        },
      ]),
    ])

    const importResult = await client.importBackup(seed)
    expect(importResult.ok).toBe(true)

    const regularNames = decodeBackup(await client.exportBackup()).map(e => e.name)
    expect(regularNames).toEqual(expect.arrayContaining([
      'database.risudat',
      'inlay/test-inlay.png',
      'inlay_sidecar/test-inlay',
      'inlay_meta/test-inlay',
    ]))

    const upstreamRes = await client.fetch('/api/backup/export?target=upstream')
    expect(upstreamRes.ok).toBe(true)
    expect(upstreamRes.headers.get('content-disposition')).toContain('-upstream.bin')

    const upstreamBackup = Buffer.from(await upstreamRes.arrayBuffer())
    const upstreamNames = decodeBackup(upstreamBackup).map(e => e.name)

    expect(upstreamNames).toContain('database.risudat')
    expect(upstreamNames.some(name => name.startsWith('inlay/'))).toBe(false)
    expect(upstreamNames.some(name => name.startsWith('inlay_sidecar/'))).toBe(false)
    expect(upstreamNames.some(name => name.startsWith('inlay_meta/'))).toBe(false)

    const regularDb = normalizeBackup(await client.exportBackup()).normalized
    const upstreamDb = normalizeBackup(upstreamBackup).normalized
    expect(upstreamDb).toEqual(regularDb)
  })
})

describe('content-type compatibility', () => {
  test('import works with application/octet-stream', async () => {
    const srv = await spawnServer()
    servers.push(srv)
    const client = await createClient(srv.port, srv.password)

    const seed = createSeedBackup({ characterCount: 1 })
    const before = normalizeBackup(seed)

    const prepRes = await client.fetch('/api/backup/import/prepare', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ size: seed.byteLength }),
    })
    expect(prepRes.ok).toBe(true)

    const impRes = await client.fetch('/api/backup/import', {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: new Uint8Array(seed),
    })
    const result = await impRes.json() as { ok: boolean }
    expect(result.ok).toBe(true)

    const exported = await client.exportBackup()
    const after = normalizeBackup(exported)
    expect(after.normalized.characterCount).toBe(before.normalized.characterCount)
    expect(after.normalized.characters).toEqual(before.normalized.characters)
  })
})

// Heartbeats prevent proxy timeouts during long post-upload work.

type NdjsonEvent =
  | { type: 'progress'; bytes: number; totalBytes: number }
  | { type: 'heartbeat' }
  | { type: 'done'; ok: boolean; assetsRestored?: number; coldStorageFailed?: number }
  | { type: 'error'; message: string }

interface NdjsonImportResult {
  response: Response
  events: NdjsonEvent[]
  done?: Extract<NdjsonEvent, { type: 'done' }>
  errors: Array<Extract<NdjsonEvent, { type: 'error' }>>
  progresses: Array<Extract<NdjsonEvent, { type: 'progress' }>>
  heartbeats: Array<Extract<NdjsonEvent, { type: 'heartbeat' }>>
}

async function importViaNdjson(
  client: { fetch: (path: string, init?: RequestInit) => Promise<Response> },
  seed: Buffer,
): Promise<NdjsonImportResult> {
  const prepRes = await client.fetch('/api/backup/import/prepare', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ size: seed.byteLength }),
  })
  if (!prepRes.ok) throw new Error(`prepare failed: ${prepRes.status} ${await prepRes.text()}`)

  const response = await client.fetch('/api/backup/import', {
    method: 'POST',
    headers: {
      'content-type': 'application/x-risu-backup',
      'accept': 'application/x-ndjson',
    },
    body: new Uint8Array(seed),
  })
  const text = await response.text()
  const events: NdjsonEvent[] = text
    .split('\n')
    .filter(line => line.length > 0)
    .map(line => JSON.parse(line) as NdjsonEvent)

  return {
    response,
    events,
    done: events.find((e): e is Extract<NdjsonEvent, { type: 'done' }> => e.type === 'done'),
    errors: events.filter((e): e is Extract<NdjsonEvent, { type: 'error' }> => e.type === 'error'),
    progresses: events.filter((e): e is Extract<NdjsonEvent, { type: 'progress' }> => e.type === 'progress'),
    heartbeats: events.filter((e): e is Extract<NdjsonEvent, { type: 'heartbeat' }> => e.type === 'heartbeat'),
  }
}

describe('ndjson streaming import', () => {
  test('T1: round-trip database matches non-NDJSON path byte-for-byte (normalized)', async () => {
    const seed = createSeedBackup({ characterCount: 3, chatsPerCharacter: 2, messagesPerChat: 4 })

    const srvBaseline = await spawnServer()
    servers.push(srvBaseline)
    const clientBaseline = await createClient(srvBaseline.port, srvBaseline.password)
    await clientBaseline.importBackup(seed)
    const baselineExport = await clientBaseline.exportBackup()

    const srvNdjson = await spawnServer()
    servers.push(srvNdjson)
    const clientNdjson = await createClient(srvNdjson.port, srvNdjson.password)
    const ndjson = await importViaNdjson(clientNdjson, seed)
    expect(ndjson.response.ok).toBe(true)
    expect(ndjson.done?.ok).toBe(true)
    const ndjsonExport = await clientNdjson.exportBackup()

    const baseline = normalizeBackup(baselineExport)
    const fromNdjson = normalizeBackup(ndjsonExport)
    expect(fromNdjson.normalized.characterCount).toBe(baseline.normalized.characterCount)
    expect(fromNdjson.normalized.characters).toEqual(baseline.normalized.characters)
    expect(fromNdjson.normalized.personaCount).toBe(baseline.normalized.personaCount)
  })

  test('T2: assets survive the NDJSON path with identical fingerprints', async () => {
    const seed = createSeedBackup({ characterCount: 2, includeAssets: true })
    const seedFingerprints = fingerprintAssets(seed)
    expect(seedFingerprints.length).toBe(2)

    const srv = await spawnServer()
    servers.push(srv)
    const client = await createClient(srv.port, srv.password)

    const ndjson = await importViaNdjson(client, seed)
    expect(ndjson.done?.ok).toBe(true)
    expect(ndjson.errors).toEqual([])

    const exported = await client.exportBackup()
    expect(fingerprintAssets(exported)).toEqual(seedFingerprints)
  })

  // Cold-storage migration runs after upload, during the phase heartbeats must cover.
  test('T3: cold-storage character is restored when imported via NDJSON', async () => {
    const fullCharData = {
      character: {
        name: 'NdjsonColdChar',
        chaId: 'cold-char-ndjson-key',
        image: '', type: 'character',
        desc: 'Imported via NDJSON',
        firstMessage: 'Hello from NDJSON path!',
        chats: [{
          message: [{ role: 'char', data: 'Hello from NDJSON path!' }],
          note: '', name: 'Chat 1', localLore: [],
        }],
        chatPage: 0, firstMsgIndex: -1,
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
        { name: 'NdjsonColdChar', coldKey: 'ndjson-key', fullData: fullCharData },
      ],
    })

    const srv = await spawnServer()
    servers.push(srv)
    const client = await createClient(srv.port, srv.password)

    const ndjson = await importViaNdjson(client, seed)
    expect(ndjson.done?.ok).toBe(true)
    expect(ndjson.done?.coldStorageFailed ?? 0).toBe(0)

    const { normalized } = normalizeBackup(await client.exportBackup())
    const restored = normalized.characters.find(c => c.chaId === 'cold-char-ndjson-key')
    expect(restored).toBeDefined()
    expect(restored!.name).toBe('NdjsonColdChar')
    expect(restored!.firstMessages[0]).toBe('Hello from NDJSON path!')
  })

  test('T4: malformed backup emits error event, no done, prior data intact', async () => {
    const srv = await spawnServer()
    servers.push(srv)
    const client = await createClient(srv.port, srv.password)

    const goodSeed = createSeedBackup({ characterCount: 1 })
    await client.importBackup(goodSeed)
    const beforeExport = await client.exportBackup()
    const before = normalizeBackup(beforeExport)

    const badBackup = encodeBackup([
      { name: 'some-random-asset.png', data: Buffer.from('not-a-real-png') },
    ])

    const ndjson = await importViaNdjson(client, badBackup)
    expect(ndjson.errors.length).toBeGreaterThanOrEqual(1)
    expect(ndjson.done).toBeUndefined()

    const afterExport = await client.exportBackup()
    const after = normalizeBackup(afterExport)
    expect(after.normalized.characterCount).toBe(before.normalized.characterCount)
    expect(after.normalized.characters).toEqual(before.normalized.characters)
  })

  test('T5: emits at least one progress event with monotonically increasing bytes', async () => {
    const seed = createSeedBackup({ characterCount: 5, chatsPerCharacter: 3, messagesPerChat: 6, includeAssets: true })

    const srv = await spawnServer()
    servers.push(srv)
    const client = await createClient(srv.port, srv.password)

    const ndjson = await importViaNdjson(client, seed)
    expect(ndjson.done?.ok).toBe(true)
    expect(ndjson.progresses.length).toBeGreaterThanOrEqual(1)

    let last = -1
    for (const p of ndjson.progresses) {
      expect(p.bytes).toBeGreaterThanOrEqual(last)
      expect(p.totalBytes).toBe(seed.byteLength)
      last = p.bytes
    }
    expect(last).toBeLessThanOrEqual(seed.byteLength)
  })

  // A 100 ms heartbeat needs event-loop yields; 60 ms chunk gaps force them.
  test('T6: heartbeats fire during processing when interval is tight', async () => {
    const srv = await spawnServer({ env: { BACKUP_NDJSON_HEARTBEAT_MS: '100' } })
    servers.push(srv)
    const client = await createClient(srv.port, srv.password)

    const seed = createSeedBackup({ characterCount: 2, includeAssets: true })

    const prepRes = await client.fetch('/api/backup/import/prepare', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ size: seed.byteLength }),
    })
    expect(prepRes.ok).toBe(true)

    const chunkSize = Math.max(1, Math.ceil(seed.byteLength / 5))
    let offset = 0
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (offset >= seed.byteLength) { controller.close(); return }
        const end = Math.min(offset + chunkSize, seed.byteLength)
        const chunk = new Uint8Array(seed.subarray(offset, end))
        offset = end
        if (offset < seed.byteLength) await new Promise(r => setTimeout(r, 60))
        controller.enqueue(chunk)
      },
    })

    const response = await client.fetch('/api/backup/import', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-risu-backup',
        'accept': 'application/x-ndjson',
        'content-length': String(seed.byteLength),
      },
      body: body as unknown as BodyInit,
      duplex: 'half',
    } as RequestInit & { duplex: 'half' })

    const text = await response.text()
    const events: NdjsonEvent[] = text
      .split('\n')
      .filter(line => line.length > 0)
      .map(line => JSON.parse(line) as NdjsonEvent)
    const done = events.find((e): e is Extract<NdjsonEvent, { type: 'done' }> => e.type === 'done')
    const heartbeats = events.filter(e => e.type === 'heartbeat')

    expect(done?.ok).toBe(true)
    expect(heartbeats.length).toBeGreaterThanOrEqual(1)
  })

})

describe('malformed import safety', () => {
  test('import rejects backup missing database.risudat without wiping existing data', async () => {
    const srv = await spawnServer()
    servers.push(srv)
    const client = await createClient(srv.port, srv.password)

    const seed = createSeedBackup({ characterCount: 1 })
    await client.importBackup(seed)
    const beforeExport = await client.exportBackup()
    const before = normalizeBackup(beforeExport)

    const badBackup = encodeBackup([
      { name: 'some-random-asset.png', data: Buffer.from('not-a-real-png') },
    ])

    const res = await client.fetch('/api/backup/import', {
      method: 'POST',
      headers: { 'content-type': 'application/x-risu-backup' },
      body: new Uint8Array(badBackup),
    })
    const body = await res.json().catch(() => ({ error: res.statusText })) as Record<string, unknown>
    const rejected = !res.ok || body.error || !body.ok
    expect(rejected).toBe(true)

    const afterExport = await client.exportBackup()
    const after = normalizeBackup(afterExport)
    expect(after.normalized.characterCount).toBe(before.normalized.characterCount)
    expect(after.normalized.characters).toEqual(before.normalized.characters)
  })

  test('import rejects truncated backup', async () => {
    const srv = await spawnServer()
    servers.push(srv)
    const client = await createClient(srv.port, srv.password)

    const seed = createSeedBackup()
    await client.importBackup(seed)

    const validBackup = createSeedBackup({ characterCount: 2 })
    const truncated = validBackup.subarray(0, Math.floor(validBackup.length / 2))

    const res = await client.fetch('/api/backup/import', {
      method: 'POST',
      headers: { 'content-type': 'application/x-risu-backup' },
      body: new Uint8Array(truncated),
    })
    const body = await res.json().catch(() => ({})) as Record<string, unknown>
    const rejected = !res.ok || body.error || !body.ok
    expect(rejected).toBe(true)

    const afterExport = await client.exportBackup()
    const after = normalizeBackup(afterExport)
    expect(after.normalized.characterCount).toBe(1)
  })
})
