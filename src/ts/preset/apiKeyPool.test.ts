import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BaseProviderDefinition } from './types'

const { mockDb } = vi.hoisted(() => ({ mockDb: { db: { apiKeyPool: {} } } }))

vi.mock('src/ts/storage/database.svelte', () => ({
  getDatabase: () => mockDb.db,
}))

import { addApiKey, listApiKeyProviderOptions, listApiKeys } from './apiKeyPool'

let clock = 1000
beforeEach(() => {
  mockDb.db = { apiKeyPool: {} }
  clock = 1000
  vi.spyOn(Date, 'now').mockImplementation(() => clock++)
})

describe('apiKeyPool', () => {
  it('keeps similar provider ids in separate credential scopes', () => {
    const hosted = addApiKey({ name: 'hosted', key: 'hosted-key', provider: 'acme-hosted' })
    const direct = addApiKey({ name: 'direct', key: 'direct-key', provider: 'acme-direct' })
    expect(hosted.provider).toBe('acme-hosted')
    expect(direct.provider).toBe('acme-direct')
    expect(listApiKeys('acme-hosted').map(entry => entry.name)).toEqual(['hosted'])
    expect(listApiKeys('acme-direct').map(entry => entry.name)).toEqual(['direct'])
    expect(listApiKeys('acme')).toEqual([])
  })

  it('shares one Cloudflare API token across Workers AI and AI Gateway', () => {
    const cloudflare = addApiKey({
      name: 'Cloudflare',
      key: 'cf-token',
      provider: 'cloudflare-workers-ai',
    })
    expect(cloudflare.provider).toBe('cloudflare')
    expect(listApiKeys('cloudflare-workers-ai').map(entry => entry.name)).toEqual(['Cloudflare'])
    expect(listApiKeys('cloudflare-ai-gateway').map(entry => entry.name)).toEqual(['Cloudflare'])
    expect(listApiKeys('cloudflare-ai-gateway--anthropic').map(entry => entry.name)).toEqual(['Cloudflare'])
  })

  it('filters new-key providers by model provider visibility with explicit exceptions', () => {
    const provider = (id: string, displayName: string) =>
      ({ id, displayName, providerGroupId: id, providerGroupDisplayName: displayName }) as BaseProviderDefinition
    const baseProviders = {
      hosted: provider('acme-hosted', 'Acme Hosted'),
      models: provider('acme-models', 'Acme Models'),
      workers: provider('cloudflare-workers-ai', 'Cloudflare Workers AI'),
      gateway: provider('cloudflare-ai-gateway', 'Cloudflare AI Gateway'),
    }
    const options = listApiKeyProviderOptions(baseProviders, new Set(['acme-hosted', 'cloudflare-workers-ai']))
    expect(options.map(option => option.id)).toEqual(
      expect.arrayContaining(['acme-models', 'cloudflare', 'voyage', 'novelai']),
    )
    expect(options.map(option => option.id)).not.toContain('acme-hosted')
    expect(options.filter(option => option.id === 'cloudflare')).toEqual([{ id: 'cloudflare', name: 'Cloudflare' }])
  })
})
