import type { ModelsDevCatalog } from './modelsDev'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const NOW = 1_800_000_000_000
const { store, state } = vi.hoisted(() => ({
  store: { db: {} as { modelProfileVisibleProviderIds?: string[] } },
  state: { body: '', fetchCount: 0, persistent: null as unknown },
}))
vi.mock('src/ts/stores.svelte', () => ({ DBState: store }))
vi.mock('src/ts/network/nativeFetch', () => ({
  fetchNative: async () => {
    state.fetchCount += 1
    return new Response(state.body)
  },
}))
vi.mock('src/ts/storage/persistentKv', () => ({
  readPersistentJson: async () => state.persistent,
  writePersistentJson: async (_key: string, value: unknown) => {
    state.persistent = value
  },
}))

import { getModelsDevCatalog, getOfficialRegistry, resetModelsDevRuntimeForTests, syncRemoteRegistry } from './remote'
import { getOfficialRegistryId } from './loader'

function catalog() {
  return {
    demo: {
      id: 'demo',
      name: 'Demo',
      npm: '@ai-sdk/openai-compatible',
      api: 'https://api.demo.test/v1',
      env: ['DEMO_API_KEY'],
      doc: 'https://docs.demo.test',
      models: {
        chat: {
          id: 'chat',
          name: 'Demo Chat',
          attachment: false,
          reasoning: false,
          tool_call: true,
          structured_output: true,
          temperature: true,
          release_date: '2026-01-01',
          last_updated: '2026-06-01',
          modalities: { input: ['text'], output: ['text'] },
          limit: { context: 128000, output: 8192 },
          cost: { input: 1, output: 4, cache_read: 0.1 },
        },
      },
    },
  }
}

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
  store.db = {}
  state.body = JSON.stringify(catalog())
  state.fetchCount = 0
  state.persistent = null
  resetModelsDevRuntimeForTests()
})

describe('syncRemoteRegistry', () => {
  it('downloads models.dev into the separate cache and exposes profiles', async () => {
    const result = await syncRemoteRegistry()
    expect(result).toMatchObject({ ok: true, changed: true, downloaded: true })
    expect(state.fetchCount).toBe(1)
    expect(state.persistent).toMatchObject({ catalog: { demo: { models: { chat: expect.any(Object) } } } })
    expect((await getModelsDevCatalog())?.demo.models.chat.cost).toEqual({
      input: 1,
      output: 4,
      cache_read: 0.1,
    })
    expect(store.db).not.toHaveProperty('modelProfileRegistryCache')
    const entry = getOfficialRegistry().registries[getOfficialRegistryId()]
    expect(entry?.profiles?.['demo:chat']).toBeTruthy()
    expect(entry?.profiles?.['developer:echo']).toBeTruthy()
    expect(entry?.profiles?.['developer:custom']).toBeTruthy()
  })

  it('hydrates a fresh persistent cache without a network request', async () => {
    state.persistent = {
      schemaVersion: 1,
      fetchedAt: NOW,
      contentHash: 'cached',
      catalog: catalog(),
    }
    const result = await syncRemoteRegistry()
    expect(result).toMatchObject({ ok: true, changed: false, downloaded: false })
    expect(state.fetchCount).toBe(0)
    expect(getOfficialRegistry().registries[getOfficialRegistryId()]?.profiles?.['demo:chat']).toBeTruthy()
  })

  it('leaves providers added by later catalogs off', async () => {
    store.db = { modelProfileVisibleProviderIds: ['demo'] }
    await syncRemoteRegistry()
    const updated: ModelsDevCatalog = catalog()
    updated.newcomer = {
      ...updated.demo,
      id: 'newcomer',
      name: 'Newcomer',
    }
    state.body = JSON.stringify(updated)
    await syncRemoteRegistry(true)
    expect(store.db.modelProfileVisibleProviderIds).toEqual(['demo'])
  })
})
