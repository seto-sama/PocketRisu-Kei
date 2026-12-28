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
import { makeTestChat } from '../../storage/__testChat'
import type { character } from 'src/ts/storage/database.svelte'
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

  test.each([
    { noRetry: true, calls: 1 },
    { noRetry: undefined, calls: 3 },
  ])('calls a failing provider $calls times when noRetry is $noRetry', async ({ noRetry, calls }) => {
    registerTestProvider()
    const preset = pluginPreset()
    Object.assign(mockDb, { modelPresets: [preset], requestRetrys: 2 })
    const provider = vi.fn(async () => ({ success: false, content: 'Rejected', noRetry }))
    pluginRuntime.providers.set('test-provider', provider)
    try {
      const result = await requestChatData(
        {
          formated: [{ role: 'user', content: 'Synthetic' }],
          bias: {},
          tools: [],
          modelPresetOverrideId: preset.id,
        },
        'translate',
      )
      expect(provider).toHaveBeenCalledTimes(calls)
      expect(result).toMatchObject({ type: 'fail', result: 'Rejected' })
    } finally {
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
          currentChar: { triggerscript: [{ type: 'request', effect: [] }] } as never,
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
  afterEach(() => {
    vi.unstubAllGlobals()
    delete mockDb.modelPresets
    delete mockDb.characters
    delete mockDb.modules
  })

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

  test('sends the same assistant tools every round and replays earlier calls as tool messages', async () => {
    mockDb.showRequestStatus = false
    const requests: { tools?: { function: { name: string } }[]; messages: Record<string, unknown>[] }[] = []
    vi.stubGlobal('fetch', async (_url: string, options: RequestInit) => {
      requests.push(JSON.parse(String(options.body)))
      const tool_calls =
        requests.length === 1
          ? [{ id: 'call', type: 'function', function: { name: 'read_docs', arguments: '{"topic":"lua"}' } }]
          : undefined
      return Response.json({ choices: [{ message: { content: 'ok', tool_calls } }] })
    })
    const handler = vi.fn<(name: string, args: unknown) => Promise<string>>(async () => 'result')
    const ask = (preset: ReturnType<typeof httpPreset>) =>
      askPreset(
        preset,
        'test',
        [
          { role: 'user', content: 'before' },
          {
            role: 'assistant',
            content: 'answer',
            calls: [{ id: 'old', name: 'read', args: '{}', output: 'seen' }],
          },
          { role: 'user', content: 'sample' },
        ],
        handler,
        new AbortController().signal,
        vi.fn(),
      )
    await ask(httpPreset())
    expect(handler).toHaveBeenCalledWith('read_docs', { topic: 'lua' })
    const [first, second] = requests
    expect(second.tools).toEqual(first.tools)
    const names = first.tools.map(tool => tool.function.name)
    expect(names).toContain('read_dom')
    expect(names).not.toContain('view_inlay')
    expect(first.messages.slice(-4)).toMatchObject([
      { role: 'assistant', tool_calls: [{ id: 'old', function: { name: 'read', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'old', content: 'seen' },
      { role: 'assistant', content: 'answer' },
      { role: 'user', content: 'sample' },
    ])
    const toolless = httpPreset()
    toolless.profileSnapshot.capabilities = []
    await ask(toolless)
    expect(requests.at(-1).tools).toBeUndefined()
    expect(requests.at(-1).messages.slice(-3)).toMatchObject([
      { role: 'user' },
      { role: 'assistant', content: 'answer' },
      { role: 'user' },
    ])
  })

  test.each([
    [200, false],
    [409, false],
    [200, true],
  ] as const)(
    'completes the tool loop through the shared result checkpoint (HTTP %s, local tools %s)',
    async (checkpointStatus, local) => {
      const preset = httpPreset()
      preset.toolUse = !local
      const currentChat = makeTestChat({ modules: ['dice'], modelBinding: { main: preset.id, aux: {} } })
      const currentChar = { chaId: 'sender', chats: [currentChat], triggerscript: [] } as character
      Object.assign(mockDb, {
        showRequestStatus: false,
        modelPresets: [preset],
        characters: [currentChar],
        modules: [{ id: 'dice', mcp: { url: 'internal:dice' } }],
      })
      configureRevenantGenerationClient({ createAuth: async () => 'auth', getSyncClientId: () => 'client' })
      trackRevenantGenerationJob('http-message', 'http-round')
      const rounds = []
      const name = local ? 'lookup' : 'rollDice'
      let checkpoint: Record<string, unknown> | undefined
      vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
        const body = JSON.parse(String(options.body))
        if (url.startsWith('/api/generation/kometes/')) {
          checkpoint = body
          return Response.json({ error: 'Completion refused' }, { status: checkpointStatus })
        }
        rounds.push(body)
        const call = { id: 'call-1', type: 'function', function: { name, arguments: '{"notation":"1d1"}' } }
        const message = rounds.length === 1 ? { content: 'Checking', tool_calls: [call] } : { content: 'Final answer' }
        return Response.json({ choices: [{ message }] })
      })
      const result = await requestChatData(
        {
          formated: [{ role: 'user', content: 'Synthetic prompt' }],
          bias: {},
          chatId: 'http-message',
          revenantWorkflowId: 'http-workflow',
          tools: local ? [{ name, description: '', inputSchema: {} }] : undefined,
          rememberToolUsage: true,
          currentChar,
          currentChat,
          localToolHandler: local ? async () => 'Local result' : undefined,
        },
        'model',
      )
      expect(rounds).toHaveLength(2)
      expect(rounds[0].tools).toMatchObject([{ function: { name } }])
      expect(rounds[1].messages.at(-1)).toMatchObject({
        role: 'tool',
        content: expect.stringContaining(local ? 'Local result' : 'Rolled 1d1: 1'),
      })
      const text = local
        ? 'Checking\n\nFinal answer'
        : 'Checking\n\n<tool_call>Synthetic saved tool result</tool_call>\n\nFinal answer'
      expect(checkpoint).toEqual({ content: text })
      expect(result).toMatchObject(
        checkpointStatus === 200
          ? { type: 'success', result: text, toolExecuted: true }
          : { type: 'fail', noRetry: true, result: 'HTTP 409: Completion refused' },
      )
    },
  )
})
