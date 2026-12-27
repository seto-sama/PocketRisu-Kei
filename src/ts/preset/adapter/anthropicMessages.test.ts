import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createTestModelPreset, createTestProfileSnapshot } from './__testFixtures'
import { captureFetch, collectStream, decodingFetch, jsonResponse, sseResponse } from './__testDecodingFetch'
import type { ModelPreset, ResolvedModelProfileSnapshot } from '../types'
import { sendAnthropicChatRequest, streamAnthropicChatRequest } from './anthropicMessages'
import type { LLMRequestInit } from '../../network/transportTypes'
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
})

describe('Anthropic batches', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const batchUrl = 'https://demo.test/v1/messages/batches/batch-1'

  function sendBatch(resultFor: (customId: string) => unknown, abortSignal?: AbortSignal) {
    const calls: { request: string; ephemeral: boolean }[] = []
    let customId = ''
    const fetchImpl = decodingFetch(async (input, init: LLMRequestInit) => {
      const url = String(input)
      calls.push({ request: `${init.method} ${url}`, ephemeral: init.ephemeral === true })
      if (url === `${batchUrl}/results`) return new Response(`${JSON.stringify(resultFor(customId))}\n`)
      if (url === batchUrl) return jsonResponse({ id: 'batch-1', processing_status: 'ended' })
      if (init.body !== '{}') customId = JSON.parse(init.body as string).requests[0].custom_id
      return jsonResponse({ id: 'batch-1', processing_status: 'in_progress' })
    })
    const preset = makePreset({ claudeBatching: true })
    const response = sendAnthropicChatRequest(
      preset,
      { messages: messagesWithSystem, fetchImpl, abortSignal },
      { apiKey: 'k' },
    )
    return { calls, response }
  }

  test('polls the batch and reads its result without registering more generations', async () => {
    const usage = { input_tokens: 3, output_tokens: 2 }
    const { calls, response } = sendBatch(custom_id => ({
      custom_id,
      result: { type: 'succeeded', message: { content: [{ type: 'text', text: 'hello' }], usage } },
    }))
    await vi.advanceTimersByTimeAsync(3_000)
    expect(await response).toMatchObject({ text: 'hello', providerUsage: usage })
    expect(calls).toEqual([
      { request: 'POST https://demo.test/v1/messages/batches', ephemeral: false },
      { request: `GET ${batchUrl}`, ephemeral: true },
      { request: `GET ${batchUrl}/results`, ephemeral: true },
    ])
  })

  test('reports why the batched request failed', async () => {
    const { response } = sendBatch(custom_id => ({
      custom_id,
      result: { type: 'errored', error: { error: { message: 'prompt is too long' } } },
    }))
    const failure = expect(response).rejects.toThrow('prompt is too long')
    await vi.advanceTimersByTimeAsync(3_000)
    await failure
  })

  test('cancels the batch when the request is aborted', async () => {
    const controller = new AbortController()
    const { calls, response } = sendBatch(() => undefined, controller.signal)
    const failure = expect(response).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(1_000)
    controller.abort()
    await failure
    expect(calls.at(-1)).toEqual({ request: `POST ${batchUrl}/cancel`, ephemeral: true })
  })
})
