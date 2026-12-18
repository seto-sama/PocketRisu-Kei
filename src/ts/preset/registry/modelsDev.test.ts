import { describe, expect, test } from 'vitest'
import { buildPreparedRequest } from '../adapter/buildRequest'
import { resolveSnapshot } from './snapshot'
import { buildModelsDevRegistry, MODELS_DEV_REGISTRY_ID, type ModelsDevCatalog, type ModelsDevModel } from './modelsDev'

function provider(overrides: Partial<ModelsDevCatalog[string]> = {}): ModelsDevCatalog[string] {
  return {
    id: 'demo',
    name: 'Demo Provider',
    npm: '@ai-sdk/openai-compatible',
    api: 'https://api.demo.test/v1',
    env: ['DEMO_API_KEY'],
    doc: 'https://docs.demo.test/models',
    models: {},
    ...overrides,
  }
}

function model(overrides: Record<string, unknown> = {}): ModelsDevModel {
  return {
    id: 'chat',
    name: 'Chat',
    attachment: true,
    reasoning: true,
    reasoning_options: [{ type: 'effort', values: ['low', 'high'] }],
    tool_call: true,
    structured_output: true,
    temperature: true,
    release_date: '2026-01-01',
    last_updated: '2026-06-02',
    modalities: { input: ['text', 'image'], output: ['text'] },
    limit: { context: 128000, output: 16384 },
    ...overrides,
  }
}

describe('buildModelsDevRegistry', () => {
  function buildDemoSnapshot() {
    const registry = buildModelsDevRegistry({
      demo: provider({ models: { chat: model() } }),
    })
    return { registry, snapshot: resolveSnapshot(registry, 'demo:chat') }
  }

  test('exposes supported generation controls once', () => {
    const { snapshot } = buildDemoSnapshot()
    const uiByKey = new Map(snapshot.uiSchema.fields.map(field => [field.key, field]))
    expect(uiByKey.get('apiKey')).toMatchObject({
      widget: 'secret',
      visibility: 'info',
      group: 'credentials',
    })
    const reasoning = snapshot.schema.find(field => field.key === 'reasoning_effort')
    expect(reasoning).toMatchObject({
      labelKey: 'reasoningEffort',
      helpKey: 'reasoningEffort',
    })
    expect(reasoning?.enum?.map(option => option.value)).toEqual(['low', 'high'])
    expect(uiByKey.get('max_tokens')).toMatchObject({
      widget: 'slider',
      visibility: 'basic',
      disableable: true,
      group: 'generation',
    })
    expect(uiByKey.get('temperature')).toMatchObject({
      widget: 'slider',
      disableable: true,
      group: 'generation',
    })
  })

  test.each([
    {
      providerId: 'anthropic',
      npm: '@ai-sdk/anthropic',
      modelId: 'claude-sonnet',
      family: 'claude',
      reasoningKey: 'effort',
      reasoningPath: 'output_config.effort',
    },
    {
      providerId: 'google',
      npm: '@ai-sdk/google',
      modelId: 'gemini-pro',
      family: 'gemini',
      reasoningKey: 'thinkingLevel',
      reasoningPath: 'generationConfig.thinkingConfig.thinkingLevel',
    },
  ] as const)('offers only catalog effort levels on $providerId profiles', fixture => {
    const entry = provider({
      id: fixture.providerId,
      npm: fixture.npm,
      models: {
        [fixture.modelId]: model({
          id: fixture.modelId,
          family: fixture.family,
          reasoning_options: [
            { type: 'effort', values: ['low', 'high'] },
            { type: 'budget_tokens', min: 1024 },
          ],
        }),
      },
    })
    const snapshot = resolveSnapshot(
      buildModelsDevRegistry({ [fixture.providerId]: entry }),
      `${fixture.providerId}:${fixture.modelId}`,
    )
    const reasoning = snapshot.schema.find(field => field.key === fixture.reasoningKey)
    expect(reasoning?.enum?.map(option => option.value)).toEqual(['low', 'high'])
    expect(reasoning?.mapsTo).toEqual({ target: 'body', path: fixture.reasoningPath })
    expect(snapshot.schema.some(field => field.key === 'thinking_tokens')).toBe(false)
  })

  test('declares context caching only for Google-hosted Gemini models with a cache_read price', () => {
    const cost = { input: 1, output: 2, cache_read: 0.1 }
    const registry = buildModelsDevRegistry({
      google: provider({
        id: 'google',
        npm: '@ai-sdk/google',
        models: {
          cached: model({ id: 'cached', family: 'gemini', cost }),
          uncached: model({ id: 'uncached', family: 'gemini', cost: { input: 1, output: 2 } }),
        },
      }),
      proxy: provider({
        id: 'proxy',
        npm: '@ai-sdk/google',
        models: { gemini: model({ id: 'gemini', family: 'gemini', cost }) },
      }),
    })
    const proxied = resolveSnapshot(registry, 'proxy:gemini')
    expect(resolveSnapshot(registry, 'google:cached').capabilities).toContain('cache')
    expect(resolveSnapshot(registry, 'google:uncached').capabilities).not.toContain('cache')
    expect(proxied.adapterKind).toBe('google-gemini')
    expect(proxied.capabilities).not.toContain('cache')
  })

  test.each([
    {
      providerId: 'openai',
      npm: '@ai-sdk/openai',
      modelId: 'gpt-5.6',
      family: 'gpt',
      tiers: ['auto', 'default', 'flex', 'priority'],
    },
    {
      providerId: 'google',
      npm: '@ai-sdk/google',
      modelId: 'gemini-3.6-flash',
      family: 'gemini',
      tiers: ['flex', 'priority'],
    },
    {
      providerId: 'openrouter',
      npm: '@openrouter/ai-sdk-provider',
      modelId: 'openai/gpt-6',
      family: 'gpt',
      tiers: ['default', 'flex', 'priority'],
    },
    {
      providerId: 'openrouter',
      npm: '@openrouter/ai-sdk-provider',
      modelId: 'google/gemini-3.6-flash',
      family: 'gemini',
      tiers: ['default', 'flex', 'priority'],
    },
  ] as const)('exposes service tiers on $providerId:$modelId', fixture => {
    const entry = provider({
      id: fixture.providerId,
      npm: fixture.npm,
      models: {
        [fixture.modelId]: model({ id: fixture.modelId, family: fixture.family }),
      },
    })
    const snapshot = resolveSnapshot(
      buildModelsDevRegistry({ [fixture.providerId]: entry }),
      `${fixture.providerId}:${fixture.modelId}`,
    )
    const serviceTier = snapshot.schema.find(field => field.key === 'service_tier')
    expect(serviceTier?.enum?.map(option => option.value)).toEqual(fixture.tiers)
    expect(snapshot.uiSchema.fields.find(field => field.key === 'service_tier')).toMatchObject({
      widget: 'select',
      visibility: 'basic',
    })
    const prepared = buildPreparedRequest({
      preset: {
        id: 'preset',
        name: 'Service tier',
        profileSnapshot: snapshot,
        userValues: { service_tier: 'flex' },
        createdAt: 0,
        updatedAt: 0,
      },
      credential: { apiKey: 'test-key' },
    })
    expect(prepared.body.service_tier).toBe('flex')
  })

  test('uses native Responses fields when a non-GPT route declares that shape', () => {
    const catalog = {
      demo: provider({
        models: {
          chat: model({
            family: 'custom',
            provider: { shape: 'responses' },
          }),
        },
      }),
    }
    const snapshot = resolveSnapshot(buildModelsDevRegistry(catalog), 'demo:chat')
    expect(snapshot.adapterKind).toBe('openai-responses')
    expect(snapshot.endpoint.url).toBe('https://api.demo.test/v1/responses')
    expect(snapshot.schema.find(field => field.key === 'max_output_tokens')?.mapsTo).toEqual({
      target: 'body',
      path: 'max_output_tokens',
    })
    expect(snapshot.schema.find(field => field.key === 'reasoning_effort')?.mapsTo).toEqual({
      target: 'body',
      path: 'reasoning.effort',
    })
    expect(snapshot.schema.some(field => field.key === 'openaiApiMode')).toBe(false)
  })

  test('builds standard Vertex Gemini snapshots from the same catalog', () => {
    const vertex = provider({
      id: 'google-vertex',
      name: 'Google Vertex',
      npm: '@ai-sdk/google-vertex',
      api: undefined,
      models: {
        'google/gemini-2.5-pro': model({
          id: 'google/gemini-2.5-pro',
          name: 'Gemini 2.5 Pro',
        }),
      },
    })
    const snapshot = resolveSnapshot(
      buildModelsDevRegistry({ 'google-vertex': vertex }),
      'google-vertex:google/gemini-2.5-pro',
    )
    expect(snapshot.adapterKind).toBe('google-gemini')
    expect(snapshot.endpoint.kind).toBe('vertex-gemini')
    expect(snapshot.auth.kind).toBe('google-service-account')
    expect(snapshot.modelId).toBe('gemini-2.5-pro')
    expect(snapshot.schema.find(field => field.key === 'location')).toMatchObject({
      default: 'global',
      labelKey: 'location',
      helpKey: 'modelPresetLocationHelp',
    })
    expect(snapshot.schema.some(field => field.key === 'projectId')).toBe(false)
    expect(snapshot.schema.some(field => field.key === 'endpointUrl')).toBe(false)
  })

  function buildBedrockSnapshots() {
    const bedrock = provider({
      id: 'amazon-bedrock',
      name: 'Amazon Bedrock',
      npm: '@ai-sdk/amazon-bedrock',
      api: undefined,
      models: {
        'amazon.nova-lite-v1:0': model({
          id: 'amazon.nova-lite-v1:0',
          name: 'Nova Lite',
        }),
        'global.anthropic.claude-sonnet': model({
          id: 'global.anthropic.claude-sonnet',
          name: 'Claude Sonnet',
          provider: { npm: '@ai-sdk/anthropic' },
        }),
        'openai.gpt-5.6-sol': model({
          id: 'openai.gpt-5.6-sol',
          name: 'GPT-5.6 Sol',
          family: 'gpt',
          provider: {
            npm: '@ai-sdk/amazon-bedrock/mantle',
            api: 'https://bedrock-mantle.${AWS_REGION}.api.aws/openai/v1',
            shape: 'responses',
          },
        }),
      },
    })
    const registry = buildModelsDevRegistry({ 'amazon-bedrock': bedrock })
    return {
      expectedProfileCount: Object.keys(bedrock.models).length,
      profileCount: Object.keys(registry.registries[MODELS_DEV_REGISTRY_ID]?.profiles ?? {}).length,
      native: resolveSnapshot(registry, 'amazon-bedrock:global.anthropic.claude-sonnet'),
      mantle: resolveSnapshot(registry, 'amazon-bedrock:openai.gpt-5.6-sol'),
    }
  }

  test('builds native Amazon Bedrock Converse models with regional auth', () => {
    const { native, profileCount, expectedProfileCount } = buildBedrockSnapshots()
    expect(profileCount).toBe(expectedProfileCount)
    expect(native.adapterKind).toBe('amazon-bedrock')
    expect(native.endpoint).toEqual({ kind: 'amazon-bedrock' })
    expect(native.auth).toEqual({
      kind: 'aws-bedrock',
      fields: ['bedrockCredential'],
    })
    expect(native.schema.find(field => field.key === 'bedrockRegion')).toMatchObject({
      default: 'us-east-1',
      required: true,
      mapsTo: { target: 'custom', path: 'bedrockRegion' },
    })
    expect(native.schema.find(field => field.key === 'maxTokens')).toMatchObject({
      semantic: 'maxOutputTokens',
      mapsTo: { target: 'body', path: 'inferenceConfig.maxTokens' },
    })
  })

  test('builds every Workers AI model on the Cloudflare account endpoint', () => {
    const workers = provider({
      id: 'cloudflare-workers-ai',
      name: 'Cloudflare Workers AI',
      npm: '@ai-sdk/openai-compatible',
      api: 'https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/ai/v1',
      models: {
        '@cf/meta/llama': model({ id: '@cf/meta/llama', name: 'Llama' }),
        '@cf/openai/gpt-oss': model({
          id: '@cf/openai/gpt-oss',
          name: 'GPT OSS',
          family: 'gpt',
        }),
      },
    })
    const registry = buildModelsDevRegistry({ 'cloudflare-workers-ai': workers })
    const profiles = registry.registries[MODELS_DEV_REGISTRY_ID]?.profiles ?? {}
    const snapshot = resolveSnapshot(registry, 'cloudflare-workers-ai:@cf/meta/llama')
    expect(Object.keys(profiles)).toHaveLength(2)
    expect(snapshot.adapterKind).toBe('openai-compatible')
    expect(snapshot.endpoint).toEqual({
      kind: 'cloudflare-ai',
      path: 'chat/completions',
    })
    expect(snapshot.auth).toEqual({ kind: 'bearer', fields: ['cloudflareApiToken'] })
    expect(snapshot.schema.find(field => field.key === 'cloudflareAccountId')).toMatchObject({
      helpKey: 'cloudflareAccountIdHelp',
      required: true,
      secret: true,
      mapsTo: { target: 'custom', path: 'cloudflareAccountId' },
    })
    expect(snapshot.uiSchema.fields.find(field => field.key === 'cloudflareAccountId')).toMatchObject({
      widget: 'secret',
      visibility: 'basic',
    })
    expect(snapshot.schema.some(field => field.key === 'cloudflareGatewayId')).toBe(false)
  })
})
