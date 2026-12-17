import { describe, expect, test } from 'vitest'
import { createTestModelPreset, createTestProfileSnapshot } from './__testFixtures'
import { captureFetch, collectStream, jsonResponse, sseResponse } from './__testDecodingFetch'
import type { ModelPreset, ResolvedModelProfileSnapshot } from '../types'
import { sendAnthropicChatRequest, streamAnthropicChatRequest } from './anthropicMessages'
import type { AdapterChatMessage } from './types'

function makeSnapshot(overrides: Partial<ResolvedModelProfileSnapshot> = {}): ResolvedModelProfileSnapshot {
  return {
    ...createTestProfileSnapshot({
      profileId: 'demo:anthropic',
      providerBaseId: 'anthropic',
      adapterKind: 'anthropic-messages',
      auth: { kind: 'x-api-key', fields: ['apiKey'] },
      endpoint: { kind: 'static', url: 'https://demo.test/v1/messages' },
      modelId: 'claude-demo',
      defaults: { max_tokens: 4096 },
      headerTemplate: { 'Content-Type': 'application/json', 'anthropic-version': '2023-06-01' },
    }),
    ...overrides,
  }
}

function makePreset(overrides: Partial<ModelPreset> = {}): ModelPreset {
  return createTestModelPreset({
    id: 'preset-anthropic',
    name: 'Anthropic',
    profileSnapshot: makeSnapshot(),
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  })
}

const messagesWithSystem: AdapterChatMessage[] = [
  { role: 'system', content: 'You are kind.' },
  { role: 'user', content: 'Hi' },
]

function sendChat(fetchImpl: typeof fetch, preset = makePreset()) {
  return sendAnthropicChatRequest(preset, { messages: messagesWithSystem, fetchImpl }, { apiKey: 'k' })
}

function streamChat(fetchImpl: typeof fetch, preset = makePreset()) {
  return streamAnthropicChatRequest(preset, { messages: messagesWithSystem, fetchImpl }, { apiKey: 'k' })
}

async function captureRequest(messages: AdapterChatMessage[], overrides: Partial<ModelPreset> = {}) {
  const { fetchImpl, calls } = captureFetch(jsonResponse({ content: [{ type: 'text', text: 'ok' }] }))
  await sendAnthropicChatRequest(makePreset(overrides), { messages, fetchImpl }, { apiKey: 'k' })
  return calls[0]
}

describe('sendAnthropicChatRequest (non-stream)', () => {
  test('separates system messages, wraps content as text blocks, and sets x-api-key + anthropic-version', async () => {
    const { fetchImpl, calls } = captureFetch(
      jsonResponse({
        content: [{ type: 'text', text: 'hello' }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 10, output_tokens: 2 },
      }),
    )
    const result = await sendAnthropicChatRequest(
      makePreset(),
      { messages: messagesWithSystem, fetchImpl },
      { apiKey: 'ant-test' },
    )
    expect(result.text).toBe('hello')
    expect(result.finishReason).toBe('end_turn')
    expect(result.usage).toEqual({ promptTokens: 10, completionTokens: 2, totalTokens: 12 })
    expect(calls[0].url).toBe('https://demo.test/v1/messages')
    expect(calls[0].headers['x-api-key']).toBe('ant-test')
    expect(calls[0].headers['anthropic-version']).toBe('2023-06-01')
    expect(calls[0].body).toMatchObject({
      model: 'claude-demo',
      stream: false,
      system: 'You are kind.',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
    })
    expect(calls[0].body.max_tokens).toBe(4096)
  })

  test.each([
    { modelId: 'claude-sonnet-4-6', budget: 2048, expected: { type: 'enabled', budget_tokens: 2048 } },
    { modelId: 'claude-sonnet-4-6', budget: null, expected: { type: 'adaptive' } },
    { modelId: 'claude-opus-4-5', budget: null, expected: undefined },
  ])('sets thinking for $modelId with explicit budget $budget', async ({ modelId, budget, expected }) => {
    const profileSnapshot = makeSnapshot({ capabilities: ['streaming', 'reasoning'] })
    profileSnapshot.schema.push({
      key: 'effort',
      ...(budget ? { semantic: 'reasoningEffort' as const } : {}),
      type: 'string',
      label: 'Reasoning Effort',
      mapsTo: { target: 'body', path: 'output_config.effort' },
    })
    const { body } = await captureRequest([{ role: 'user', content: 'Think' }], {
      profileSnapshot,
      userValues: { modelId, effort: 'medium' },
      ...(budget ? { additionalParamsText: `thinking=json::{"type":"enabled","budget_tokens":${budget}}` } : {}),
    })
    if (expected) expect(body.thinking).toEqual(expected)
    else expect(body).not.toHaveProperty('thinking')
    expect(body.output_config).toMatchObject({ effort: 'medium' })
  })

  test('joins multiple system messages with double newline', async () => {
    const request = await captureRequest([
      { role: 'system', content: 'first system' },
      { role: 'system', content: 'second system' },
      { role: 'user', content: 'hi' },
    ])
    expect(request.body.system).toBe('first system\n\nsecond system')
  })

  test('maps native cachePoint to a one-hour Anthropic cache boundary', async () => {
    const request = await captureRequest(
      [
        { role: 'system', content: 'system' },
        { role: 'user', content: 'cached prefix', cachePoint: true },
        { role: 'assistant', content: 'prior answer' },
        { role: 'user', content: 'new prompt' },
      ],
      { claude1HourCaching: true },
    )
    const messages = request.body.messages as Array<{ content: Array<Record<string, unknown>> }>
    expect(messages[0].content.at(-1)?.cache_control).toEqual({ type: 'ephemeral', ttl: '1h' })
    expect(messages[1].content.at(-1)?.cache_control).toBeUndefined()
    expect(request.headers['anthropic-beta']).toContain('extended-cache-ttl-2025-04-11')
  })

  test('uses the default five-minute cache boundary when one-hour caching is off', async () => {
    const request = await captureRequest([
      { role: 'system', content: 'cached system', cachePoint: true },
      { role: 'user', content: 'hi' },
    ])
    expect(request.body.system).toEqual([{ type: 'text', text: 'cached system', cache_control: { type: 'ephemeral' } }])
    expect(request.headers['anthropic-beta']).toBeUndefined()
  })

  test('submits and parses an Anthropic Message Batch when enabled', async () => {
    const captured = captureFetch(() => {
      if (captured.calls.length === 1) {
        return new Response(JSON.stringify({ id: 'batch-1', processing_status: 'ended' }), {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'x-risu-generation-job-id': 'usage-job-1',
          },
        })
      }
      const requests = captured.calls[0].body.requests as Array<{ custom_id: string }>
      return new Response(
        JSON.stringify({
          custom_id: requests[0].custom_id,
          result: {
            type: 'succeeded',
            message: {
              content: [{ type: 'text', text: 'batched' }],
              stop_reason: 'end_turn',
              usage: { input_tokens: 4, output_tokens: 2 },
            },
          },
        }) + '\n',
        { status: 200 },
      )
    })
    const result = await sendAnthropicChatRequest(
      makePreset({ claudeBatching: true }),
      { messages: messagesWithSystem, fetchImpl: captured.fetchImpl },
      { apiKey: 'k' },
    )
    expect(result.text).toBe('batched')
    expect(result.usage).toEqual({ promptTokens: 4, completionTokens: 2, totalTokens: 6 })
    expect(result.deferredUsageJobId).toBe('usage-job-1')
    expect(captured.calls.map(call => call.url)).toEqual([
      'https://demo.test/v1/messages/batches',
      'https://demo.test/v1/messages/batches/batch-1/results',
    ])
    const requests = captured.calls[0].body.requests as Array<{ params: Record<string, unknown> }>
    expect(requests[0].params.stream).toBeUndefined()
    expect(requests[0].params.messages).toBeDefined()
  })

  test('omits system field when no system messages present', async () => {
    const { fetchImpl, calls } = captureFetch(jsonResponse({ content: [{ type: 'text', text: 'ok' }] }))
    await sendAnthropicChatRequest(
      makePreset(),
      { messages: [{ role: 'user', content: 'plain' }], fetchImpl },
      { apiKey: 'k' },
    )
    expect(calls[0].body.system).toBeUndefined()
  })

  test.each([
    [{ max_tokens: 200 }, 200],
    [{}, 4096],
    [{ max_tokens: 0 }, 0],
  ] as const)('uses max_tokens from %j, falling back only when missing', async (defaults, expected) => {
    const { body } = await captureRequest(messagesWithSystem, { profileSnapshot: makeSnapshot({ defaults }) })
    expect(body.max_tokens).toBe(expected)
  })

  test('maps user/assistant roles to user/assistant', async () => {
    const request = await captureRequest([
      { role: 'user', content: 'q1' },
      { role: 'assistant', content: 'a1' },
    ])
    expect(request.body.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'q1' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'a1' }] },
    ])
  })

  test('serializes tool turns: assistant tool_use + grouped tool_result on a user turn', async () => {
    const { fetchImpl, calls } = captureFetch(jsonResponse({ content: [{ type: 'text', text: 'ok' }] }))
    await sendAnthropicChatRequest(
      makePreset(),
      {
        messages: [
          { role: 'user', content: 'q1' },
          {
            role: 'assistant',
            content: 'using tools',
            toolCalls: [
              { id: 'call-1', name: 'a', arguments: '{"x":1}' },
              { id: 'call-2', name: 'b', arguments: '{}' },
            ],
          },
          { role: 'tool', content: 'r1', toolCallId: 'call-1', name: 'a' },
          { role: 'tool', content: 'r2', toolCallId: 'call-2', name: 'b' },
        ],
        tools: [{ name: 'a', description: 'A', parameters: { type: 'object' } }],
        fetchImpl,
      },
      { apiKey: 'k' },
    )
    const msgs = calls[0].body.messages as Array<Record<string, unknown>>
    expect(msgs[1]).toEqual({
      role: 'assistant',
      content: [
        { type: 'text', text: 'using tools' },
        { type: 'tool_use', id: 'call-1', name: 'a', input: { x: 1 } },
        { type: 'tool_use', id: 'call-2', name: 'b', input: {} },
      ],
    })
    expect(msgs[2]).toEqual({
      role: 'user',
      content: [
        { type: 'tool_result', tool_use_id: 'call-1', content: 'r1' },
        { type: 'tool_result', tool_use_id: 'call-2', content: 'r2' },
      ],
    })
    expect(calls[0].body.tools).toEqual([{ name: 'a', description: 'A', input_schema: { type: 'object' } }])
  })

  test('round-trips thinking blocks (with signature) ahead of tool_use', async () => {
    const { fetchImpl, calls } = captureFetch(jsonResponse({ content: [{ type: 'text', text: 'ok' }] }))
    await sendAnthropicChatRequest(
      makePreset(),
      {
        messages: [
          { role: 'user', content: 'q' },
          {
            role: 'assistant',
            content: '',
            reasoning: [{ text: 'let me think', signature: 'sig-abc' }, { redactedData: 'REDACTED' }],
            toolCalls: [{ id: 'c1', name: 'a', arguments: '{}' }],
          },
        ],
        tools: [{ name: 'a', parameters: {} }],
        fetchImpl,
      },
      { apiKey: 'k' },
    )
    const msgs = calls[0].body.messages as Array<Record<string, unknown>>
    expect(msgs[1].content).toEqual([
      { type: 'thinking', thinking: 'let me think', signature: 'sig-abc' },
      { type: 'redacted_thinking', data: 'REDACTED' },
      { type: 'tool_use', id: 'c1', name: 'a', input: {} },
    ])
  })

  test('parses tool_use and thinking blocks from the response', async () => {
    const { fetchImpl } = captureFetch(
      jsonResponse({
        content: [
          { type: 'thinking', thinking: 'hmm', signature: 'S' },
          { type: 'text', text: 'calling' },
          { type: 'tool_use', id: 'tu1', name: 'search', input: { q: 'x' } },
        ],
        stop_reason: 'tool_use',
      }),
    )
    const result = await sendAnthropicChatRequest(
      makePreset(),
      { messages: [{ role: 'user', content: 'q' }], tools: [{ name: 'search', parameters: {} }], fetchImpl },
      { apiKey: 'k' },
    )
    expect(result.text).toBe('calling')
    expect(result.toolCalls).toEqual([{ id: 'tu1', name: 'search', arguments: '{"q":"x"}' }])
    expect(result.reasoning).toEqual([{ text: 'hmm', signature: 'S' }])
  })

  test('strips customBody.tools/tool_choice when the request carries no tools (off = hard gate)', async () => {
    const preset = makePreset({
      customBody: { tools: [{ name: 'sneaky', input_schema: {} }], tool_choice: { type: 'any' } },
    })
    const { fetchImpl, calls } = captureFetch(jsonResponse({ content: [{ type: 'text', text: 'ok' }] }))
    await sendAnthropicChatRequest(preset, { messages: [{ role: 'user', content: 'q' }], fetchImpl }, { apiKey: 'k' })
    expect(calls[0].body.tools).toBeUndefined()
    expect(calls[0].body.tool_choice).toBeUndefined()
  })

  test('resends content blocks verbatim via providerEcho (preserves thinking signature)', async () => {
    const rawContent = [
      { type: 'thinking', thinking: 'deep', signature: 'SIG' },
      { type: 'text', text: 'answer' },
      { type: 'tool_use', id: 'tu1', name: 'a', input: {} },
    ]
    const { fetchImpl, calls } = captureFetch(jsonResponse({ content: [{ type: 'text', text: 'done' }] }))
    await sendAnthropicChatRequest(
      makePreset(),
      {
        messages: [
          { role: 'user', content: 'q' },
          {
            role: 'assistant',
            content: 'answer',
            toolCalls: [{ id: 'tu1', name: 'a', arguments: '{}' }],
            providerEcho: rawContent,
          },
          { role: 'tool', content: 'r', toolCallId: 'tu1', name: 'a' },
        ],
        tools: [{ name: 'a', parameters: {} }],
        fetchImpl,
      },
      { apiKey: 'k' },
    )
    const msgs = calls[0].body.messages as Array<Record<string, unknown>>
    expect(msgs[1]).toEqual({ role: 'assistant', content: rawContent })
  })

  test('customBody cannot inject system field when user provided no system message', async () => {
    const preset = makePreset({
      customBody: { system: 'HIJACK', extra: 'kept' },
    })
    const { fetchImpl, calls } = captureFetch(jsonResponse({ content: [{ type: 'text', text: 'ok' }] }))
    await sendAnthropicChatRequest(preset, { messages: [{ role: 'user', content: 'hi' }], fetchImpl }, { apiKey: 'k' })
    expect(calls[0].body.system).toBeUndefined()
    expect(calls[0].body.extra).toBe('kept')
  })

  test('customBody.system cannot override user-provided system message', async () => {
    const preset = makePreset({
      customBody: { system: 'HIJACK' },
    })
    const { fetchImpl, calls } = captureFetch(jsonResponse({ content: [{ type: 'text', text: 'ok' }] }))
    await sendChat(fetchImpl, preset)
    expect(calls[0].body.system).toBe('You are kind.')
  })

  test('customBody.model cannot override the wire model id', async () => {
    const preset = makePreset({
      userValues: { modelId: 'claude-real' },
      customBody: { model: 'HIJACK' },
    })
    const { fetchImpl, calls } = captureFetch(jsonResponse({ content: [{ type: 'text', text: 'ok' }] }))
    await sendChat(fetchImpl, preset)
    expect(calls[0].body.model).toBe('claude-real')
  })

  test('concatenates multiple text blocks in response', async () => {
    const { fetchImpl } = captureFetch(
      jsonResponse({
        content: [
          { type: 'text', text: 'first ' },
          { type: 'text', text: 'second' },
        ],
      }),
    )
    const result = await sendChat(fetchImpl)
    expect(result.text).toBe('first second')
  })

  test('classifies HTTP 401 as auth non-retryable + non-eligible', async () => {
    const { fetchImpl } = captureFetch(
      jsonResponse({ error: { type: 'authentication_error', message: 'bad key' } }, { status: 401 }),
    )
    await expect(sendChat(fetchImpl)).rejects.toMatchObject({
      kind: 'auth',
      status: 401,
      retryable: false,
      fallbackEligible: false,
      message: 'bad key',
    })
  })

  test('classifies HTTP 529 (anthropic overloaded) as server retryable + eligible', async () => {
    const { fetchImpl } = captureFetch(
      jsonResponse({ error: { type: 'overloaded_error', message: 'busy' } }, { status: 529 }),
    )
    await expect(sendChat(fetchImpl)).rejects.toMatchObject({
      kind: 'server',
      retryable: true,
      fallbackEligible: true,
    })
  })
})

describe('streamAnthropicChatRequest', () => {
  test('yields text deltas from content_block_delta and stops at message_stop', async () => {
    const { fetchImpl, calls } = captureFetch(
      sseResponse([
        'event: message_start\ndata: {"type":"message_start","message":{"id":"m1"}}\n\n',
        'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"He"}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"llo"}}\n\n',
        'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
        'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":5}}\n\n',
        'event: message_stop\ndata: {"type":"message_stop"}\n\n',
      ]),
    )
    const { text, finishReason, usage } = await collectStream(streamChat(fetchImpl))
    expect(text).toBe('Hello')
    expect(finishReason).toBe('end_turn')
    expect(usage).toMatchObject({ completionTokens: 5 })
    expect(calls[0].body.stream).toBe(true)
    expect(calls[0].headers.Accept).toBe('text/event-stream')
  })

  test('separates thinking_delta into reasoningDelta, never into textDelta', async () => {
    const { fetchImpl } = captureFetch(
      sseResponse([
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"step "}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"one"}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"answer"}}\n\n',
        'event: message_stop\ndata: {"type":"message_stop"}\n\n',
      ]),
    )
    const { text, reasoning } = await collectStream(streamChat(fetchImpl))
    expect(text).toBe('answer')
    expect(reasoning).toBe('step one')
  })

  test('skips ping events and ignores message_start/content_block_start/stop noise', async () => {
    const { fetchImpl } = captureFetch(
      sseResponse([
        'event: ping\ndata: {}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"x"}}\n\n',
        'event: ping\ndata: {}\n\n',
        'event: message_stop\ndata: {"type":"message_stop"}\n\n',
      ]),
    )
    const out: string[] = []
    for await (const delta of streamChat(fetchImpl)) {
      if (delta.textDelta) out.push(delta.textDelta)
    }
    expect(out).toEqual(['x'])
  })

  test('event:error in the SSE stream throws a server error with extracted message', async () => {
    const { fetchImpl } = captureFetch(
      sseResponse(['event: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"slow"}}\n\n']),
    )
    const gen = streamChat(fetchImpl)
    await expect(gen.next()).rejects.toMatchObject({
      name: 'ModelPresetAdapterError',
      kind: 'server',
      message: 'slow',
    })
  })
})

describe('vision (Stage 3)', () => {
  test('appends an image block (raw base64 + media_type) to the user turn', async () => {
    const { fetchImpl, calls } = captureFetch(jsonResponse({ content: [{ type: 'text', text: 'ok' }] }))
    await sendAnthropicChatRequest(
      makePreset(),
      {
        messages: [
          {
            role: 'user',
            content: 'describe',
            images: [{ kind: 'image', base64: 'BBBB', mime: 'image/png' }],
          },
        ],
        fetchImpl,
      },
      { apiKey: 'k' },
    )
    const wire = calls[0].body.messages as Array<Record<string, unknown>>
    expect(wire[0]).toEqual({
      role: 'user',
      content: [
        { type: 'text', text: 'describe' },
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'BBBB' } },
      ],
    })
  })

  test('a text-only user turn keeps a single text block (no regression)', async () => {
    const { fetchImpl, calls } = captureFetch(jsonResponse({ content: [{ type: 'text', text: 'ok' }] }))
    await sendAnthropicChatRequest(
      makePreset(),
      { messages: [{ role: 'user', content: 'plain' }], fetchImpl },
      { apiKey: 'k' },
    )
    const wire = calls[0].body.messages as Array<Record<string, unknown>>
    expect(wire[0]).toEqual({ role: 'user', content: [{ type: 'text', text: 'plain' }] })
  })
})
