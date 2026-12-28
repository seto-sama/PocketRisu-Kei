import { afterAll, expect, test } from 'vitest'
import { createClient } from '../testSupport/compat/client.js'
import { encodeBackup, encodeRisuSaveLegacy } from '../testSupport/compat/encode.js'
import { normalizeBackup } from '../testSupport/compat/normalize.js'
import { spawnServer, type ServerHandle } from '../testSupport/compat/spawnServer.js'

const modelPresetFields: Record<string, unknown> = {
  modelPresets: [
    {
      id: 'preset-1',
      name: 'Static endpoint',
      profileSnapshot: {
        profileId: 'openai:standard',
        endpoint: { kind: 'static', url: 'https://provider.test/v1/chat/completions' },
        schema: [{ key: 'apiKey', type: 'string', secret: true, mapsTo: { target: 'auth', path: 'apiKey' } }],
        uiSchema: { groups: [], fields: [] },
      },
      userValues: { modelId: 'model-1', apiKey: 'synthetic-inline-key' },
      sourceProfile: { registryId: 'bundled', profileId: 'openai:standard', profileVersion: 1 },
      migrationSource: { sourceKind: 'global', sourcePath: 'db.aiModel', configHash: 'hash' },
      apiKeyRef: 'key-1',
      orphanValues: { legacyField: 'kept' },
    },
    {
      id: 'preset-2',
      name: 'Vertex endpoint',
      profileSnapshot: { profileId: 'vertex-openai:standard', endpoint: { kind: 'vertex-openai' }, schema: [] },
      userValues: { location: 'us-east5' },
      apiKeyRef: 'key-2',
    },
  ],
  apiKeyPool: {
    'key-1': { id: 'key-1', name: 'First', provider: 'openai:standard', key: 'synthetic-key' },
    'key-2': { id: 'key-2', name: 'Second', provider: 'vertex-openai:standard', key: '{"type":"synthetic"}' },
  },
  modelBinding: { kind: 'modelPreset', id: 'preset-1' },
  subModelBinding: { kind: 'pluginModel', id: 'pluginmodel:::summarizer' },
  taskModelBindings: {
    memory: { kind: 'modelPreset', id: 'preset-1' },
    translate: { kind: 'manualRequired', reason: 'unsupported provider' },
    emotion: { kind: 'modelPreset', id: 'preset-2' },
  },
  modelPresetMigrationVersion: 1,
  modelPresetMigrationAppliedAt: 1_700_000_000_000,
  modelPresetMigrationReport: { version: 1, createdModelPresetCount: 2, warnings: [] },
}

const servers: ServerHandle[] = []
afterAll(async () => {
  await Promise.allSettled(servers.map(s => s.cleanup()))
})

async function importIntoNewServer(backup: Buffer | Uint8Array) {
  const srv = await spawnServer()
  servers.push(srv)
  const client = await createClient(srv.port, srv.password)
  expect((await client.importBackup(Buffer.from(backup))).ok).toBe(true)
  return client.exportBackup()
}

test('model presets, keys, bindings and migration state survive two backup round-trips', async () => {
  const database = {
    characters: [{ chaId: 'character-1', name: 'Character', type: 'character', chats: [], chatPage: 0 }],
    apiType: 'openai',
    ...modelPresetFields,
  }
  const first = await importIntoNewServer(
    encodeBackup([{ name: 'database.risudat', data: encodeRisuSaveLegacy(database) }]),
  )
  const second = await importIntoNewServer(first)
  for (const exported of [first, second]) {
    const raw = normalizeBackup(exported).raw as Record<string, unknown>
    for (const [field, value] of Object.entries(modelPresetFields)) expect(raw[field], field).toEqual(value)
    expect(raw.apiType).toBe('openai')
    expect(raw.characters).toHaveLength(1)
  }
})
