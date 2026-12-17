import { describe, test, expect, afterEach } from 'vitest'
import { encodeLocalPluginStorageValue } from '../../shared/localPluginStorageValue.mjs'
import { decode as decodeMessagePack, encode as encodeMessagePack } from 'msgpackr'
import { createEntityDelta } from '../../shared/entities.mjs'
import { spawnServer, type ServerHandle } from '../testSupport/compat/spawnServer.js'
import { createClient } from '../testSupport/compat/client.js'
import { createSeedBackup } from '../testSupport/compat/seed.js'
import { decodeRisuDat, normalizeBackup, fingerprintAssets } from '../testSupport/compat/normalize.js'
import { encodeBackup, encodeRisuSaveBlocks } from '../testSupport/compat/encode.js'
import { decodeBackup } from '../testSupport/compat/decode.js'

const servers: ServerHandle[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map(s => s.cleanup()))
})

describe('backup round-trip', () => {
  test('imports repeated split chat IDs as independent inline chats', async () => {
    const server = await spawnServer()
    servers.push(server)
    const client = await createClient(server.port, server.password)
    const data = encodeRisuSaveBlocks([
      {
        type: 7,
        name: 'owner',
        data: Buffer.from(
          JSON.stringify({
            chaId: 'owner',
            name: 'Example',
            type: 'character',
            chats: { __risuSplitChats: 1, ids: ['x', 'x'] },
          }),
        ),
      },
      ...['one', 'two'].map(name => ({
        type: 3,
        name,
        data: Buffer.from(
          JSON.stringify({
            chaId: 'owner',
            chatId: 'x',
            chat: { name, message: [{ role: 'char', data: name }] },
          }),
        ),
      })),
    ])
    expect(await client.importBackup(encodeBackup([{ name: 'database.risudat', data }]))).toMatchObject({ ok: true })
    const { raw } = normalizeBackup(await client.exportBackup())
    const [owner] = raw.characters as { chats: { id: string }[] }[]
    expect(owner.chats).toMatchObject([{ message: [{ data: 'one' }] }, { message: [{ data: 'two' }] }])
    expect(owner.chats[0].id).not.toBe(owner.chats[1].id)
  })

  test('round-trip preserves the core database and asset payloads', async () => {
    const srvA = await spawnServer()
    servers.push(srvA)
    const clientA = await createClient(srvA.port, srvA.password)

    const seed = createSeedBackup({ characterCount: 2, chatsPerCharacter: 2, messagesPerChat: 3, includeAssets: true })
    const fingerprints = fingerprintAssets(seed)
    expect(fingerprints).not.toHaveLength(0)
    const importResult = await clientA.importBackup(seed)
    expect(importResult.ok).toBe(true)

    const exportA = await clientA.exportBackup()
    expect(fingerprintAssets(exportA)).toEqual(fingerprints)

    const srvB = await spawnServer()
    servers.push(srvB)
    const clientB = await createClient(srvB.port, srvB.password)

    const importB = await clientB.importBackup(exportA)
    expect(importB.ok).toBe(true)

    const exportB = await clientB.exportBackup()
    expect(fingerprintAssets(exportB)).toEqual(fingerprints)

    const normA = normalizeBackup(exportA)
    const normB = normalizeBackup(exportB)

    expect(normB.normalized.characters).toEqual(normA.normalized.characters)
    expect(normB.normalized.personaCount).toBe(normA.normalized.personaCount)
    // Setting keys may gain defaults from the server, but seed keys must survive
    for (const key of normA.normalized.settingKeys) {
      expect(normB.normalized.settingKeys).toContain(key)
    }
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

    const currentResponse = await source.fetch('/api/cosmos/bootstrap')
    expect(currentResponse.status).toBe(200)
    const current = (await currentResponse.json()) as { entries: Array<{ target: { kind: string }; value: any }> }
    const pluginStorageTarget = { kind: 'plugin-storage' }
    const currentPluginStorage = current.entries.find(entry => entry.target.kind === 'plugin-storage')?.value
    const storedPluginDatabase = await source.fetch('/api/cosmos/batch', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        operations: [
          {
            target: pluginStorageTarget,
            changes: createEntityDelta(currentPluginStorage, includedPluginStorage, pluginStorageTarget),
          },
        ],
      }),
    })
    expect(storedPluginDatabase.status, await storedPluginDatabase.text()).toBe(200)

    const fullBackup = await source.exportBackup()
    const fullEntries = decodeBackup(fullBackup)
    const fullPluginEntries = fullEntries.filter(entry => entry.name.startsWith('plugin-storage/'))
    expect(fullPluginEntries.map(entry => entry.name)).toEqual(
      expect.arrayContaining(['plugin-storage/_manifest', ...encodedPluginEntries.map(entry => entry.name)]),
    )
    const localStorageData = decodeMessagePack(
      fullPluginEntries.find(entry => entry.name === encodedPluginEntries[0].name)!.data,
    ) as { value: Uint8Array; owner: string }
    expect(decodeMessagePack(localStorageData.value)).toBe('dark')
    expect(localStorageData.owner).toBe('plugin-a')
    expect(
      decodeRisuDat(fullEntries.find(entry => entry.name === 'database.risudat')!.data).pluginCustomStorage,
    ).toEqual(includedPluginStorage)

    const invalidManifestBackup = encodeBackup([
      fullEntries.find(entry => entry.name === 'database.risudat')!,
      {
        name: 'plugin-storage/_manifest',
        data: Buffer.from(JSON.stringify({ version: 1, namespaces: ['localStorage'] })),
      },
    ])
    expect(await source.importBackup(invalidManifestBackup)).not.toHaveProperty('ok', true)
    const afterRejectedImport = decodeBackup(await source.exportBackup()).filter(entry =>
      entry.name.startsWith('plugin-storage/'),
    )
    expect(afterRejectedImport.map(entry => [entry.name, entry.data.toString('base64')])).toEqual(
      fullPluginEntries.map(entry => [entry.name, entry.data.toString('base64')]),
    )

    const settingsEntries = decodeBackup(
      Buffer.from(await (await source.fetch('/api/backup/export?mode=settings')).arrayBuffer()),
    )
    expect(settingsEntries.map(entry => entry.name)).toContain('plugin-reference.png')
    expect(settingsEntries.some(entry => entry.name.startsWith('plugin-storage/'))).toBe(true)
    const estimate = await (await source.fetch('/api/backup/export/settings-estimate')).json()
    expect(estimate.pluginStorageBytes).toBe(
      settingsEntries
        .filter(entry => entry.name.startsWith('plugin-storage/'))
        .reduce((sum, entry) => sum + entry.data.length, 0),
    )
    expect(estimate.baseAssets.bytes + estimate.moduleAssets.bytes).toBe(
      settingsEntries
        .filter(entry => entry.name !== 'database.risudat' && !entry.name.startsWith('plugin-storage/'))
        .reduce((sum, entry) => sum + entry.data.length, 0),
    )
    const upstreamSettings = await source.fetch('/api/backup/export?mode=settings&target=upstream')
    expect(upstreamSettings.status).toBe(200)
    const upstreamSettingsEntries = decodeBackup(Buffer.from(await upstreamSettings.arrayBuffer()))
    expect(upstreamSettingsEntries.map(entry => entry.name)).not.toContain('plugin-reference.png')
    expect(upstreamSettingsEntries.some(entry => entry.name.startsWith('plugin-storage/'))).toBe(false)

    const partialEntries = decodeBackup(
      Buffer.from(await (await source.fetch('/api/backup/export?mode=partial')).arrayBuffer()),
    )
    expect(partialEntries.map(entry => entry.name)).toContain('plugin-reference.png')
    expect(partialEntries.some(entry => entry.name.startsWith('plugin-storage/'))).toBe(false)

    expect((await target.importBackup(fullBackup)).ok).toBe(true)
    const targetEntries = decodeBackup(await target.exportBackup()).filter(entry =>
      entry.name.startsWith('plugin-storage/'),
    )
    expect(targetEntries.map(entry => [entry.name, entry.data.toString('base64')])).toEqual(
      fullPluginEntries.map(entry => [entry.name, entry.data.toString('base64')]),
    )

    const upstreamResponse = await source.fetch('/api/backup/export?target=upstream')
    expect(upstreamResponse.status).toBe(200)
    const upstreamEntries = decodeBackup(Buffer.from(await upstreamResponse.arrayBuffer()))
    expect(upstreamEntries.some(entry => entry.name.startsWith('plugin-storage/'))).toBe(false)
    expect(
      decodeRisuDat(upstreamEntries.find(entry => entry.name === 'database.risudat')!.data).pluginCustomStorage,
    ).toEqual(includedPluginStorage)

    const saved = await source.fetch('/api/backup/server', { method: 'POST' })
    expect(saved.status).toBe(200)
    const saveEvents = (await saved.text())
      .trim()
      .split('\n')
      .map(line => JSON.parse(line))
    const savedFilename = saveEvents.find(event => event.type === 'done')?.filename
    expect(savedFilename).toBeTruthy()
    const removed = await source.fetch(`/api/assets/${Buffer.from('assets/plugin-reference.png').toString('hex')}`, {
      method: 'DELETE',
    })
    expect(removed.status).toBe(200)
    const restoredAssets = await source.fetch(`/api/backup/server/${savedFilename}/restore-assets`, { method: 'POST' })
    expect(restoredAssets.status).toBe(200)
    const restoreEvents = (await restoredAssets.text())
      .trim()
      .split('\n')
      .map(line => JSON.parse(line))
    expect(restoreEvents.find(event => event.type === 'done')).toMatchObject({ assetsRestored: 1 })
    const restoredImage = await source.fetch(
      `/api/assets/${Buffer.from('assets/plugin-reference.png').toString('hex')}/data`,
    )
    expect(Buffer.from(await restoredImage.arrayBuffer())).toEqual(Buffer.from('referenced image'))
  })

  test('converts legacy metadata to sidecars, round-trips it, and excludes inlays from upstream exports', async () => {
    const srv = await spawnServer()
    servers.push(srv)
    const client = await createClient(srv.port, srv.password)

    const seed = Buffer.concat([
      createSeedBackup({ characterCount: 1 }),
      encodeBackup([
        { name: 'inlay/test-inlay.png', data: Buffer.from('fake-inlay-image') },
        {
          name: 'inlay_sidecar/test-inlay',
          data: Buffer.from(
            JSON.stringify({
              ext: 'png',
              name: 'test-inlay.png',
              type: 'image',
            }),
          ),
        },
        {
          name: 'inlay_meta/test-inlay',
          data: Buffer.from(
            JSON.stringify({
              createdAt: 1,
              updatedAt: 2,
              charId: 'test-char-0',
              chatId: 'chat-0-0',
              imageGeneration: {
                prompt: 'synthetic portrait',
                negativePrompt: 'blur',
                seed: 123,
                preset: { tagBundleNames: ['outfit'], sceneName: 'smile' },
              },
            }),
          ),
        },
      ]),
    ])

    const importResult = await client.importBackup(seed)
    expect(importResult.ok).toBe(true)

    const exported = await client.exportBackup()
    const regularEntries = decodeBackup(exported)
    const regularNames = regularEntries.map(e => e.name)
    expect(regularNames).toEqual(
      expect.arrayContaining(['database.risudat', 'inlay/test-inlay.png', 'inlay_sidecar/test-inlay']),
    )
    expect(regularNames.some(name => name.startsWith('inlay_meta/'))).toBe(false)
    const sidecar = JSON.parse(regularEntries.find(entry => entry.name === 'inlay_sidecar/test-inlay')!.data.toString())
    expect(sidecar).toMatchObject({
      ext: 'png',
      name: 'test-inlay.png',
      meta: {
        createdAt: 1,
        updatedAt: 2,
        charId: 'test-char-0',
        chatId: 'chat-0-0',
        imageGeneration: {
          prompt: 'synthetic portrait',
          negativePrompt: 'blur',
          seed: 123,
          preset: { tagBundleNames: ['outfit'], sceneName: 'smile' },
        },
      },
    })
    expect((await client.importBackup(exported)).ok).toBe(true)
    const restored = decodeBackup(await client.exportBackup())
    expect(JSON.parse(restored.find(entry => entry.name === 'inlay_sidecar/test-inlay')!.data.toString())).toEqual(
      sidecar,
    )
    expect(restored.some(entry => entry.name.startsWith('inlay_meta/'))).toBe(false)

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

type NdjsonEvent =
  | { type: 'progress'; bytes: number; totalBytes: number }
  | { type: 'heartbeat' }
  | { type: 'done'; ok: boolean; assetsRestored?: number; coldStorageFailed?: number }
  | { type: 'error'; message: string }

interface NdjsonImportResult {
  response: Response
  done?: Extract<NdjsonEvent, { type: 'done' }>
  errors: Array<Extract<NdjsonEvent, { type: 'error' }>>
  progresses: Array<Extract<NdjsonEvent, { type: 'progress' }>>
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
      accept: 'application/x-ndjson',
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
    done: events.find((e): e is Extract<NdjsonEvent, { type: 'done' }> => e.type === 'done'),
    errors: events.filter((e): e is Extract<NdjsonEvent, { type: 'error' }> => e.type === 'error'),
    progresses: events.filter((e): e is Extract<NdjsonEvent, { type: 'progress' }> => e.type === 'progress'),
  }
}

describe('ndjson streaming import', () => {
  test('matches the JSON path for database contents and asset payloads', async () => {
    const seed = createSeedBackup({ characterCount: 3, chatsPerCharacter: 2, messagesPerChat: 4, includeAssets: true })
    const fingerprints = fingerprintAssets(seed)
    expect(fingerprints).not.toHaveLength(0)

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
    expect(ndjson.errors).toEqual([])
    expect(ndjson.progresses.length).toBeGreaterThan(0)
    const counts = ndjson.progresses.map(progress => {
      expect(progress.totalBytes).toBe(seed.byteLength)
      expect(progress.bytes).toBeLessThanOrEqual(seed.byteLength)
      return progress.bytes
    })
    expect(counts).toEqual([...counts].sort((a, b) => a - b))
    expect(fingerprintAssets(baselineExport)).toEqual(fingerprints)
    expect(fingerprintAssets(ndjsonExport)).toEqual(fingerprints)

    const baseline = normalizeBackup(baselineExport)
    const fromNdjson = normalizeBackup(ndjsonExport)
    expect(fromNdjson.normalized.characters).toEqual(baseline.normalized.characters)
    expect(fromNdjson.normalized.personaCount).toBe(baseline.normalized.personaCount)
  })

  test('cold-storage character is restored when imported via NDJSON', async () => {
    const fullCharData = {
      character: {
        name: 'NdjsonColdChar',
        chaId: 'cold-char-ndjson-key',
        image: '',
        type: 'character',
        desc: 'Imported via NDJSON',
        firstMessage: 'Hello from NDJSON path!',
        chats: [
          {
            message: [{ role: 'char', data: 'Hello from NDJSON path!' }],
            note: '',
            name: 'Chat 1',
            localLore: [],
          },
        ],
        chatPage: 0,
        firstMsgIndex: -1,
        notes: '',
        emotionImages: [],
        bias: [],
        globalLore: [],
        viewScreen: 'none',
        sdData: [],
        utilityBot: false,
        customscript: [],
        triggerscript: [],
        exampleMessage: '',
        creatorNotes: '',
        systemPrompt: '',
        postHistoryInstructions: '',
        alternateGreetings: [],
        tags: [],
        creator: '',
        characterVersion: '',
        personality: '',
        scenario: '',
        replaceGlobalNote: '',
        additionalText: '',
        chatFolders: [],
      },
    }

    const seed = createSeedBackup({
      characterCount: 1,
      coldStorageCharacters: [{ name: 'NdjsonColdChar', coldKey: 'ndjson-key', fullData: fullCharData }],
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

  test('emits heartbeats throughout a slow upload', async () => {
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
        if (offset >= seed.byteLength) {
          controller.close()
          return
        }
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
        accept: 'application/x-ndjson',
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
  test.each([
    { kind: 'missing database', format: 'json' },
    { kind: 'missing database', format: 'ndjson' },
    { kind: 'truncated', format: 'json' },
  ])('rejects $kind backup without changing stored data ($format)', async ({ kind, format }) => {
    const srv = await spawnServer()
    servers.push(srv)
    const client = await createClient(srv.port, srv.password)
    await client.importBackup(createSeedBackup({ characterCount: 1 }))
    const before = normalizeBackup(await client.exportBackup())
    const valid = createSeedBackup({ characterCount: 2 })
    const invalid =
      kind === 'truncated'
        ? valid.subarray(0, Math.floor(valid.length / 2))
        : encodeBackup([{ name: 'some-random-asset.png', data: Buffer.from('not-a-real-png') }])

    if (format === 'ndjson') {
      const result = await importViaNdjson(client, invalid)
      expect(result.errors.length).toBeGreaterThanOrEqual(1)
      expect(result.done).toBeUndefined()
    } else {
      const response = await client.fetch('/api/backup/import', {
        method: 'POST',
        headers: { 'content-type': 'application/x-risu-backup' },
        body: new Uint8Array(invalid),
      })
      expect(response.ok).toBe(false)
      expect(await response.json()).toMatchObject({ error: expect.any(String) })
    }
    expect(normalizeBackup(await client.exportBackup()).normalized.characters).toEqual(before.normalized.characters)
  })
})
