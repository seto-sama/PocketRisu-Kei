// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const { mockDb } = vi.hoisted(() => ({
  mockDb: {
    maxResponse: 2048,
    modelPresetDefaultMaxResponse: 4096,
    temperature: 100,
    top_p: 1,
    top_k: 0,
    repetition_penalty: 1,
    min_p: 0,
    top_a: 0,
    frequencyPenalty: 0,
    PresensePenalty: 0,
    thinkingTokens: 0,
    reasoningEffort: 1,
    verbosity: 1,
    seperateParametersEnabled: false,
    currentPluginProvider: '',
    systemRoleReplacement: 'user',
    systemContentReplacement: 'system: {{slot}}',
  } as Record<string, unknown>,
}))

vi.mock('src/ts/storage/database.svelte', () => ({
  getDatabase: () => mockDb,
  getCurrentChat: () => null,
  getCurrentCharacter: () => null,
  setDatabase: vi.fn(),
  setDatabaseLite: vi.fn(),
}))
vi.mock('src/ts/network/llmTransport', async () => {
  const { decodingFetch } = await import('src/ts/preset/adapter/__testDecodingFetch')
  return {
    createLLMTransportFetch: () => decodingFetch((url, options) => fetch(url, options)),
  }
})
vi.mock('src/ts/process/mcp/mcp', async importOriginal => ({
  ...(await importOriginal<typeof import('../mcp/mcp')>()),
  callTool: vi.fn(async () => [{ type: 'text', text: 'Synthetic tool result' }]),
  encodeToolCall: async () => '<tool_call>Synthetic saved tool result</tool_call>',
}))

import {
  type PluginProviderArgument,
  pluginProviderRequestContextKey,
  pluginRuntime,
} from 'src/ts/plugins/pluginRuntime'
import { v3ProviderModels } from 'src/ts/plugins/apiV3/providerModels.svelte'
import {
  modelPresetRequestFailurePolicy,
  requestModelPresetData,
  requestChatDataMain,
  requestChatData,
  testModelPreset,
} from './request'
import { ModelPresetAdapterError } from 'src/ts/preset/adapter/error'
import type { ModelPreset } from 'src/ts/preset/types'
import { LLMFlags, LLMFormat, LLMProvider, LLMTokenizer } from 'src/ts/model/types'
import {
  clearStatus,
  requestStatuses,
  settleRequestStatusTokenization,
  stopStatusTimer,
} from 'src/ts/status/requestStatus'
import { configureRevenantGenerationClient, trackRevenantGenerationJob } from '../revenant/transport/client'
import { getRequestCancellation } from 'src/ts/status/requestStatusActions'
import { registerRevenantRequestStatus, finishRevenantJobRequestStatus } from '../revenant/jobStatus'
import * as workflows from '../revenant/workflow/workflow'
import { collectStreamingText } from './shared'
import * as triggers from '../triggers'
import { callTool } from '../mcp/mcp'
import { askPreset } from '../../assistant/preset'

function pluginPreset(): ModelPreset {
  return {
    id: 'plugin-preset',
    name: 'Plugin preset',
    profileSnapshot: {
      profileId: 'plugin:test-provider',
      providerBaseId: 'developer-plugin',
      adapterKind: 'plugin',
      auth: { kind: 'none', fields: [] },
      endpoint: { kind: 'static', url: 'plugin://test-provider' },
      modelId: 'pluginmodel:::test-provider',
      schema: [
        {
          key: 'max_tokens',
          type: 'integer',
          label: 'Max response tokens',
          default: 4096,
          mapsTo: { target: 'body', path: 'max_tokens' },
        },
        {
          key: 'temperature',
          type: 'number',
          label: 'Temperature',
          default: 1,
          mapsTo: { target: 'body', path: 'temperature' },
        },
      ],
      uiSchema: { groups: [], fields: [] },
      defaults: { max_tokens: 4096, temperature: 1 },
    },
    userValues: { max_tokens: 1234, temperature: 0.25 },
    createdAt: 1,
    updatedAt: 1,
  }
}

describe('plugin-backed ModelPreset dispatch', () => {
  afterEach(async () => {
    await settleRequestStatusTokenization()
    for (const id of requestStatuses.keys()) clearStatus(id)
    stopStatusTimer()
    vi.unstubAllGlobals()
  })
  beforeEach(() => {
    vi.clearAllMocks()
    pluginRuntime.providers.clear()
    v3ProviderModels.length = 0
    delete mockDb.showRequestStatus
  })

  function registerTestProvider() {
    v3ProviderModels.push({
      id: 'pluginmodel:::test-provider',
      name: 'Test provider',
      provider: LLMProvider.AsIs,
      format: LLMFormat.Plugin,
      flags: [LLMFlags.hasFullSystemPrompt],
      parameters: [],
      tokenizer: LLMTokenizer.Unknown,
    })
  }

  test.each([false, true])('toast cancellation stops translation retries (workflow %s)', async workflow => {
    registerTestProvider()
    const preset = pluginPreset()
    Object.assign(mockDb, { modelPresets: [preset], requestRetrys: 2 })
    const finish = vi.spyOn(workflows, 'finishRevenantWorkflow').mockResolvedValue()
    const dialog = new AbortController()
    const provider = vi.fn(async () => {
      if (workflow) {
        registerRevenantRequestStatus({
          statusId: 'translation',
          jobId: 'job',
          workflowId: 'workflow',
          roomId: 'room',
          kind: 'translate',
          startedAt: Date.now(),
        })
      }
      await getRequestCancellation('translation')!()
      return { success: false, content: 'Interrupted' }
    })
    pluginRuntime.providers.set('test-provider', provider)
    try {
      await requestChatData(
        {
          formated: [{ role: 'user', content: 'Synthetic' }],
          bias: {},
          tools: [],
          chatId: 'translation',
          modelPresetOverrideId: preset.id,
          onRequestStatusCancel: () => dialog.abort(),
        },
        'translate',
        dialog.signal,
      )
      expect(provider).toHaveBeenCalledOnce()
      expect(dialog.signal.aborted).toBe(true)
      expect(finish).toHaveBeenCalledTimes(workflow ? 1 : 0)
    } finally {
      finish.mockRestore()
      finishRevenantJobRequestStatus('job', { status: 'cancelled' })
      delete mockDb.modelPresets
      delete mockDb.requestRetrys
    }
  })

  test('restarts hooks from the original prompt after failure and banned output', async () => {
    const preset = pluginPreset()
    Object.assign(mockDb, { modelPresets: [preset], requestRetrys: 2, banCharacterset: ['Hangul'] })
    registerTestProvider()
    const prompts: string[] = []
    pluginRuntime.providers.set('test-provider', async args => {
      prompts.push(args.prompt_chat[0].content)
      return { success: prompts.length > 1, content: prompts.length === 2 ? '가' : 'ok' }
    })
    pluginRuntime.replacerbeforeRequest.add(messages => {
      messages[0].content += 'B'
      return messages
    })
    const trigger = vi.spyOn(triggers, 'runTrigger').mockImplementation(async (_char, _mode, arg) => {
      const messages = JSON.parse(arg.displayData)
      messages[0].content += 'T'
      return { displayData: JSON.stringify(messages) } as never
    })
    try {
      await requestChatData(
        {
          formated: [{ role: 'user', content: 'A' }],
          bias: {},
          tools: [],
          currentChar: {} as never,
          currentChat: { id: 'origin', modelBinding: { main: preset.id, sub: preset.id } } as never,
        },
        'memory',
      )
      expect(prompts).toEqual(['ABT', 'ABT', 'ABT'])
    } finally {
      trigger.mockRestore()
      pluginRuntime.replacerbeforeRequest.clear()
      delete mockDb.modelPresets
      delete mockDb.requestRetrys
      delete mockDb.banCharacterset
    }
  })

  test('resolves an auxiliary request from its captured chat instead of the current selection', async () => {
    const preset = pluginPreset()
    mockDb.modelPresets = [preset]
    v3ProviderModels.push({
      id: 'pluginmodel:::test-provider',
      name: 'Test provider',
      provider: LLMProvider.AsIs,
      format: LLMFormat.Plugin,
      flags: [LLMFlags.hasFullSystemPrompt],
      parameters: [],
      tokenizer: LLMTokenizer.Unknown,
    })
    pluginRuntime.providers.set('test-provider', async () => ({ success: true, content: 'captured reply' }))
    try {
      const result = await requestChatDataMain(
        {
          formated: [{ role: 'user', content: 'hello' }],
          bias: {},
          currentChat: { id: 'origin', modelBinding: { main: preset.id, sub: preset.id } } as never,
        },
        'memory',
      )
      expect(result).toMatchObject({ type: 'success', result: 'captured reply' })
    } finally {
      delete mockDb.modelPresets
    }
  })

  test('stops retrying invalid provider requests but retains transient retries', () => {
    expect(
      modelPresetRequestFailurePolicy(
        new ModelPresetAdapterError('invalid-request', 'Requests ending with a model turn are not supported.', {
          status: 400,
        }),
      ),
    ).toEqual({ noRetry: true, failByServerError: false })
    expect(
      modelPresetRequestFailurePolicy(
        new ModelPresetAdapterError('server', 'temporarily unavailable', { status: 503 }),
      ),
    ).toEqual({
      noRetry: false,
      failByServerError: true,
    })
    expect(
      modelPresetRequestFailurePolicy(new ModelPresetAdapterError('server', 'bad gateway', { status: 502 })),
    ).toEqual({
      noRetry: false,
      failByServerError: false,
    })
    expect(
      modelPresetRequestFailurePolicy(
        new ModelPresetAdapterError('rate-limit', 'slow down', {
          status: 429,
          retryAfterMs: 4_000,
        }),
      ),
    ).toEqual({
      noRetry: false,
      failByServerError: true,
      retryAfterMs: 4_000,
    })
  })

  test('calls the registered addProvider function with preset-scoped parameters', async () => {
    let received: PluginProviderArgument
    let receivedSignal: AbortSignal | undefined
    v3ProviderModels.push({
      id: 'pluginmodel:::test-provider',
      name: 'Test provider',
      provider: LLMProvider.AsIs,
      format: LLMFormat.Plugin,
      flags: [LLMFlags.hasFullSystemPrompt],
      parameters: ['temperature'],
      tokenizer: LLMTokenizer.Unknown,
    })
    pluginRuntime.providers.set('test-provider', async (args, abortSignal) => {
      received = args
      receivedSignal = abortSignal
      return { success: true, content: 'plugin reply' }
    })
    const result = await testModelPreset(pluginPreset(), 'hello')
    expect(result.ok).toBe(true)
    expect(result.message).toBe('plugin reply')
    expect(received).toMatchObject({
      prompt_chat: [{ role: 'user', content: 'hello' }],
      max_tokens: 1234,
      temperature: 0.25,
      mode: 'otherAx',
    })
    expect(receivedSignal).toBeInstanceOf(AbortSignal)
    expect(received[pluginProviderRequestContextKey]).toMatchObject({
      interceptor: 'model_preset',
      generationRequest: {
        job: {
          jobType: 'otherAx',
        },
      },
    })
    const status = [...requestStatuses.values()][0]
    expect(status).toMatchObject({
      label: 'Plugin preset',
      phase: 'done',
      responseText: 'plugin reply',
    })
  })

  test('drains a plugin stream when the caller disables streaming', async () => {
    mockDb.showRequestStatus = false
    v3ProviderModels.push({
      id: 'pluginmodel:::test-provider',
      name: 'Test provider',
      provider: LLMProvider.AsIs,
      format: LLMFormat.Plugin,
      flags: [LLMFlags.hasFullSystemPrompt, LLMFlags.hasStreaming],
      parameters: [],
      tokenizer: LLMTokenizer.Unknown,
    })
    pluginRuntime.providers.set('test-provider', async () => ({
      success: true,
      content: new ReadableStream<string>({
        start(controller) {
          controller.enqueue('plugin ')
          controller.enqueue('reply')
          controller.close()
        },
      }),
    }))
    const preset = pluginPreset()
    preset.useStreaming = true
    preset.profileSnapshot.capabilities = ['streaming']

    // The editor test path never streams, even over a streaming plugin transport.
    const result = await testModelPreset(preset, 'hello')
    expect(result).toMatchObject({ ok: true, message: 'plugin reply' })
  })

  test.each([false, true])(
    'checkpoints the completed plugin reply for tool-call processing (streaming=%s)',
    async streaming => {
      mockDb.showRequestStatus = false
      v3ProviderModels.push({
        id: 'pluginmodel:::test-provider',
        name: 'Test provider',
        provider: LLMProvider.AsIs,
        format: LLMFormat.Plugin,
        flags: [LLMFlags.hasFullSystemPrompt, LLMFlags.hasStreaming],
        parameters: [],
        tokenizer: LLMTokenizer.Unknown,
      })
      pluginRuntime.providers.set('test-provider', async () => ({
        success: true,
        content: streaming
          ? new ReadableStream<string>({
              start(controller) {
                controller.enqueue('Processed ')
                controller.enqueue('reply')
                controller.close()
              },
            })
          : 'Processed reply',
      }))
      configureRevenantGenerationClient({ createAuth: async () => 'auth', getSyncClientId: () => 'client' })
      trackRevenantGenerationJob('plugin-message', 'tool-round')
      const fetch = vi.fn(async (_url: string, _options: RequestInit) => new Response('{}'))
      vi.stubGlobal('fetch', fetch)
      const preset = pluginPreset()
      preset.useStreaming = true
      preset.profileSnapshot.capabilities = ['streaming']
      const result = await requestModelPresetData(
        {
          formated: [{ role: 'user', content: 'Synthetic prompt' }],
          bias: {},
          chatId: 'plugin-message',
          useStreaming: streaming,
          revenantWorkflowId: 'plugin-workflow',
        },
        preset,
        'model',
      )
      const text = result.type === 'streaming' ? await collectStreamingText(result.result) : result.result
      expect(text).toBe('Processed reply')
      expect(fetch).toHaveBeenCalledOnce()
      expect(fetch.mock.calls[0][0]).toBe('/api/generation/kometes/tool-round/provider-result')
      expect(JSON.parse(fetch.mock.calls[0][1].body as string)).toEqual({ content: 'Processed reply' })
    },
  )
})

describe('HTTP ModelPreset completion', () => {
  afterEach(() => vi.unstubAllGlobals())

  function httpPreset() {
    const preset = pluginPreset()
    preset.profileSnapshot = {
      ...preset.profileSnapshot,
      profileId: 'http-profile',
      providerBaseId: 'test-http',
      adapterKind: 'openai-compatible',
      modelId: 'test-model',
      endpoint: { kind: 'static', url: 'https://provider.test/v1/chat/completions' },
      capabilities: ['tools'],
    }
    return preset
  }

  test('sends only enabled assistant tools and resets them on the next turn', async () => {
    mockDb.showRequestStatus = false
    const rounds: string[][] = []
    const calls = [
      [
        ['read_structure', { section: 'profile', offset: 0 }],
        ['load_tools', { groups: ['image', 'docs'] }],
      ],
      [
        ['load_tools', { groups: ['docs'] }],
        ['read_docs', { topic: 'lua', query: '' }],
        ['view_inlay', {}],
      ],
    ] as const
    vi.stubGlobal('fetch', async (_url: string, options: RequestInit) => {
      const tool_calls = calls[rounds.length]?.map(([name, args], i) => ({
        id: `call-${rounds.length}-${i}`,
        type: 'function',
        function: { name, arguments: JSON.stringify(args) },
      }))
      rounds.push(JSON.parse(String(options.body)).tools.map(tool => tool.function.name))
      return Response.json({ choices: [{ message: { content: 'ok', tool_calls } }] })
    })
    const handler = vi.fn<(name: string, args: unknown) => Promise<string>>(async () => 'result')
    const ask = () =>
      askPreset(
        httpPreset(),
        'test',
        [{ role: 'user', content: 'sample' }],
        handler,
        new AbortController().signal,
        vi.fn(),
      )
    await ask()
    await ask()
    const base = ['load_tools', 'read_structure', 'search_structure']
    const loaded = [...base, 'search_image_tags', 'propose_image', 'read_docs'].sort()
    expect(rounds.map(names => names.sort())).toEqual([base, loaded, loaded, base])
    expect(handler).toHaveBeenCalledWith('read_docs', { topic: 'lua', query: '' })
    expect(handler).not.toHaveBeenCalledWith('view_inlay', expect.anything())
  })

  test.each([
    [200, false],
    [409, false],
    [200, true],
  ] as const)(
    'completes the tool loop through the shared result checkpoint (HTTP %s, local tools %s)',
    async (checkpointStatus, local) => {
      vi.clearAllMocks()
      mockDb.showRequestStatus = false
      configureRevenantGenerationClient({ createAuth: async () => 'auth', getSyncClientId: () => 'client' })
      trackRevenantGenerationJob('http-message', 'http-round')
      let round = 0
      let checkpoint: Record<string, unknown> | undefined
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string, options: RequestInit) => {
          if (url.startsWith('/api/generation/kometes/')) {
            checkpoint = JSON.parse(options.body as string)
            return new Response(JSON.stringify({ error: 'Completion refused' }), {
              status: checkpointStatus,
            })
          }
          const message =
            round++ === 0
              ? {
                  content: 'Checking',
                  tool_calls: [
                    {
                      id: 'call-1',
                      type: 'function',
                      function: { name: 'lookup', arguments: '{}' },
                    },
                  ],
                }
              : { content: 'Final answer' }
          return new Response(JSON.stringify({ choices: [{ message }] }))
        }),
      )
      const preset = httpPreset()
      preset.toolUse = !local
      const handler = vi.fn(async () => 'Local result')
      const result = await requestModelPresetData(
        {
          formated: [{ role: 'user', content: 'Synthetic prompt' }],
          bias: {},
          chatId: 'http-message',
          revenantWorkflowId: 'http-workflow',
          tools: [{ name: 'lookup', description: '', inputSchema: {} }],
          rememberToolUsage: true,
          localToolHandler: local ? handler : undefined,
        },
        preset,
        'model',
      )
      const text = local
        ? 'Checking\n\nFinal answer'
        : 'Checking\n\n<tool_call>Synthetic saved tool result</tool_call>\n\nFinal answer'
      expect(checkpoint).toEqual({ content: text })
      expect(round).toBe(2)
      expect(callTool).toHaveBeenCalledTimes(local ? 0 : 1)
      if (local) expect(handler).toHaveBeenCalledWith('lookup', {})
      expect(result).toMatchObject(
        checkpointStatus === 200
          ? { type: 'success', result: text, toolExecuted: true }
          : { type: 'fail', noRetry: true, result: 'HTTP 409: Completion refused' },
      )
    },
  )
})
