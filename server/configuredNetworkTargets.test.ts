import { describe, expect, it, vi } from 'vitest'
import { getConfiguredLocalUrls, createConfiguredLocalUrlProvider } from './configuredNetworkTargets.js'
import { createOutboundPolicy } from './outboundPolicy.js'

function modelPreset(adapterKind: string, endpointUrl: string, overrides: Record<string, unknown> = {}) {
  return {
    id: `${adapterKind}-preset`,
    name: `${adapterKind} preset`,
    profileSnapshot: {
      profileId: `${adapterKind}-profile`,
      providerBaseId: adapterKind,
      adapterKind,
      auth: { kind: 'bearer', fields: ['apiKey'] },
      endpoint: { kind: 'static', url: endpointUrl },
      modelId: 'model',
      schema: [
        {
          key: 'endpointUrl',
          type: 'string',
          label: 'Endpoint URL',
          mapsTo: { target: 'custom', path: 'endpointUrl' },
        },
      ],
      uiSchema: { groups: [], fields: [] },
      defaults: {},
    },
    userValues: {},
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  }
}

describe('configured network targets', () => {
  it('caches targets per revision and revokes removed URLs when settings change', async () => {
    const origin = 'http://127.0.0.1:8200'
    const api = 'http://192.168.1.2:8300/api'
    let revision = 1
    const settings = {
      allowedLocalUrls: ['http://127.0.0.1:*/version'],
      hypaCustomSettings: { url: 'http://127.0.0.1:8000/old' },
    }
    const getRootValue = vi.fn((field: keyof typeof settings) => settings[field])
    const getEntity = vi.fn((_target: { kind: string; field: string }) => undefined)
    const getAllowedLocalUrls = createConfiguredLocalUrlProvider({
      getState: () => ({ revision }),
      getRootValue,
      getEntity,
    })
    const policy = createOutboundPolicy({ getAllowedLocalUrls })
    try {
      const plugin = await policy.prepare(origin + '/version')
      plugin.release()
      const first = await policy.prepare(settings.hypaCustomSettings.url + '/embeddings')
      first.release()
      const firstRootCalls = getRootValue.mock.calls.length
      const firstEntityCalls = getEntity.mock.calls.length
      const again = await policy.prepare(settings.hypaCustomSettings.url + '/embeddings')
      again.release()
      expect(getRootValue).toHaveBeenCalledTimes(firstRootCalls)
      expect(getEntity).toHaveBeenCalledTimes(firstEntityCalls)
      settings.hypaCustomSettings.url = 'http://127.0.0.1:8000/new'
      settings.allowedLocalUrls = [api]
      revision++
      await expect(policy.prepare(origin + '/version')).rejects.toMatchObject({ code: 'OUTBOUND_TARGET_BLOCKED' })
      await expect(policy.prepare('http://127.0.0.1:8000/old/embeddings')).rejects.toMatchObject({
        code: 'OUTBOUND_TARGET_BLOCKED',
      })
      const updatedRootCalls = getRootValue.mock.calls.length
      const updatedEntityCalls = getEntity.mock.calls.length
      expect(updatedRootCalls).toBeGreaterThan(firstRootCalls)
      expect(updatedEntityCalls).toBeGreaterThan(firstEntityCalls)
      const updated = await policy.prepare(settings.hypaCustomSettings.url + '/embeddings')
      expect(updated.url).toBe(settings.hypaCustomSettings.url + '/embeddings')
      updated.release()
      const model = await policy.prepare(api + '/models')
      model.release()
      await expect(policy.prepare(api + '-other')).rejects.toMatchObject({ code: 'OUTBOUND_TARGET_BLOCKED' })
      expect(getRootValue).toHaveBeenCalledTimes(updatedRootCalls)
      expect(getEntity).toHaveBeenCalledTimes(updatedEntityCalls)
    } finally {
      await policy.close()
    }
  })

  it('uses the persisted model endpoint override and isolates invalid, plugin, and echo presets', () => {
    const target = 'http://model-server:11434/v1/chat/completions'
    const urls = getConfiguredLocalUrls({
      modelPresets: [
        modelPreset('openai-compatible', 'https://provider.example/v1', {
          userValues: { endpointUrl: target },
        }),
        modelPreset('plugin', 'http://plugin-server:8080/generate'),
        modelPreset('echo', 'http://echo-server:8080/generate'),
        modelPreset('openai-compatible', 'http://model-server:*/v1'),
        { profileSnapshot: { adapterKind: 'unknown' } },
      ],
    })
    expect(urls).toContain(target)
    expect(urls).not.toContain('http://plugin-server:8080/generate')
    expect(urls).not.toContain('http://echo-server:8080/generate')
    expect(urls).toHaveLength(1)
  })

  it('adds configured embedding, GPT-SoVITS, and current ComfyUI request URLs', () => {
    const urls = getConfiguredLocalUrls({
      hypaCustomSettings: { url: 'http://embedding-server:8000/v1/' },
      ttsPresets: [
        { settings: { provider: 'fishspeech', gptSoVits: { url: 'http://unused:1' } } },
        { settings: { provider: 'gptsovits', gptSoVits: { url: 'http://voice-server:9880/' } } },
      ],
      imageGenerationPresetId: 1,
      imageGenerationPresets: [
        { settings: { sdProvider: 'comfyui', comfyUiUrl: 'http://unselected:8188' } },
        { settings: { sdProvider: 'comfyui', comfyUiUrl: 'http://comfy-server:8188/api' } },
      ],
    })
    expect(urls).toEqual([
      'http://embedding-server:8000/v1/embeddings',
      'http://voice-server:9880/tts',
      'http://comfy-server:8188/api/prompt',
      'http://comfy-server:8188/api/history',
      'http://comfy-server:8188/api/view',
    ])
  })
})
