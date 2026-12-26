import { parseChatMLCore } from '../../parser/chatMLCore'
import { compileModelPreset } from '../runtime/compilePreset'
import { describe, expect, test } from 'vitest'
import { createTestModelPreset as makePreset, createTestProfileSnapshot } from './__testFixtures'
import { captureFetch, collectStream, decodingFetch, jsonResponse, sseResponse } from './__testDecodingFetch'
import type { ResolvedModelProfileSnapshot } from '../types'
import { sendChatRequest, streamChatRequest, previewChatRequest } from './openaiCompatible'
import { createThoughtSignatureCollector, restoreThoughtSignatures } from './thoughtSignatures'
import { expandAdapterMessages } from '../../process/request/modelPresetMessages'
import type { AdapterChatMessage } from './types'

function makeSnapshot(overrides: Partial<ResolvedModelProfileSnapshot> = {}): ResolvedModelProfileSnapshot {
  return { ...createTestProfileSnapshot(), ...overrides }
}

const userMessages: AdapterChatMessage[] = [
  { role: 'system', content: 'You are helpful.' },
  { role: 'user', content: 'Hello' },
]

function sendChat(fetchImpl: typeof fetch, preset = makePreset()) {
  return sendChatRequest(preset, { messages: userMessages, fetchImpl }, { apiKey: 'sk' })
}

function streamChat(fetchImpl: typeof fetch, preset = makePreset()) {
  return streamChatRequest(preset, { messages: userMessages, fetchImpl }, { apiKey: 'sk' })
}

describe('sendChatRequest (non-stream)', () => {
  test('builds OpenAI-compatible body and parses choices/usage', async () => {
    const { fetchImpl, calls } = captureFetch(
      jsonResponse({
        choices: [
          {
            message: { role: 'assistant', content: 'hi there' },
            finish_reason: 'stop',
          },
        ],
        usage: { prompt_tokens: 9, completion_tokens: 2, total_tokens: 11 },
      }),
    )
    const result = await sendChatRequest(makePreset(), { messages: userMessages, fetchImpl }, { apiKey: 'sk-test' })
    expect(result.text).toBe('hi there')
    expect(result.finishReason).toBe('stop')
    expect(result.usage).toEqual({ promptTokens: 9, completionTokens: 2, totalTokens: 11 })
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('https://demo.test/v1/chat/completions')
    expect(calls[0].method).toBe('POST')
    expect(calls[0].headers.Authorization).toBe('Bearer sk-test')
    expect(calls[0].headers['Content-Type']).toBe('application/json')
    expect(calls[0].body).toEqual({
      model: 'demo-fast',
      stream: false,
      messages: [
        { role: 'system', content: 'You are helpful.' },
        { role: 'user', content: 'Hello' },
      ],
    })
  })

  test('passes through abort signal and normalizes AbortError', async () => {
    const controller = new AbortController()
    const abort = new Error('user cancelled')
    abort.name = 'AbortError'
    const fetchImpl: typeof fetch = decodingFetch(async (_input, init) => {
      expect(init?.signal).toBe(controller.signal)
      throw abort
    })
    await expect(
      sendChatRequest(
        makePreset(),
        { messages: userMessages, fetchImpl, abortSignal: controller.signal },
        { apiKey: 'sk' },
      ),
    ).rejects.toMatchObject({ kind: 'aborted', retryable: false })
  })

  test('translates AdapterChatMessage fields to wire format (name, tool_call_id)', async () => {
    const { fetchImpl, calls } = captureFetch(jsonResponse({ choices: [{ message: { content: 'ok' } }] }))
    await sendChatRequest(
      makePreset(),
      {
        messages: [
          {
            role: 'tool',
            content: '{"result":42}',
            name: 'calc',
            toolCallId: 'call_1',
          },
        ],
        fetchImpl,
      },
      { apiKey: 'sk' },
    )
    expect(calls[0].body.messages).toEqual([
      { role: 'tool', content: '{"result":42}', name: 'calc', tool_call_id: 'call_1' },
    ])
  })
})

describe('streamChatRequest', () => {
  test('yields textDelta chunks and stops at [DONE]', async () => {
    const { fetchImpl, calls } = captureFetch(
      sseResponse([
        'data: {"choices":[{"delta":{"content":"He"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"llo"}}]}\n\n',
        'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
        'data: [DONE]\n\n',
      ]),
    )
    const { text, finishReason } = await collectStream(streamChat(fetchImpl))
    expect(text).toBe('Hello')
    expect(finishReason).toBe('stop')
    expect(calls[0].body.stream).toBe(true)
    expect(calls[0].headers.Accept).toBe('text/event-stream')
  })

  test('separates split think tags in a DeepSeek stream when output is enabled', async () => {
    const { fetchImpl } = captureFetch(
      sseResponse([
        'data: {"choices":[{"delta":{"content":"<th"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"ink>fallback "}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"reasoning</thi"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"nk>visible answer"}}]}\n\n',
        'data: [DONE]\n\n',
      ]),
    )
    const { text, reasoning } = await collectStream(
      streamChat(
        fetchImpl,
        makePreset({ userValues: { modelId: 'deepseek-chat', customFlag_deepSeekThinkingOutput: true } }),
      ),
    )
    expect(text).toBe('visible answer')
    expect(reasoning).toBe('fallback reasoning')
  })
})

describe('tool use (Stage 1)', () => {
  const toolDef = {
    name: 'search',
    description: 'web search',
    parameters: { type: 'object', properties: { q: { type: 'string' } } },
  }

  test.each([
    ['enabled', true, true],
    ['disabled', true, false],
    ['enabled', false, false],
    [undefined, true, true],
  ] as const)('replays DeepSeek history for thinking=%s and tools=%s', async (type, tools, replay) => {
    const preset = makePreset({
      profileSnapshot: makeSnapshot({ providerBaseId: 'deepseek' }),
      customBody: type ? { thinking: { type } } : {},
    })
    const messages: AdapterChatMessage[] = [
      { role: 'assistant', content: 'first', reasoning: [{ text: 'plan' }] },
      { role: 'user', content: 'next' },
    ]
    const prepared = await previewChatRequest(preset, { messages, tools: tools ? [toolDef] : [] }, { apiKey: 'sk' })
    expect((prepared.body.messages as Record<string, unknown>[])[0].reasoning_content).toBe(replay ? 'plan' : undefined)
  })

  test('restores separate DeepSeek reasoning for a tool call and final answer', async () => {
    const preset = makePreset({ profileSnapshot: makeSnapshot({ providerBaseId: 'deepseek' }) })
    const call = { id: 'a', name: 'search', arguments: '{}' }
    const first = createThoughtSignatureCollector('openai-compatible', true)
    first.add({ choices: [{ delta: { reasoning_content: 'look ' } }] })
    first.add({
      choices: [{ delta: { reasoning_content: 'up', tool_calls: [{ id: 'a', function: { name: 'search' } }] } }],
    })
    const last = createThoughtSignatureCollector('openai-compatible', true)
    last.add({ choices: [{ message: { reasoning_content: 'summarize' } }] })
    const messages = restoreThoughtSignatures(
      [
        { role: 'assistant', responseId: 'r', content: '', toolCalls: [call], reasoning: [{ text: 'combined' }] },
        { role: 'tool', responseId: 'r', content: 'result', toolCallId: 'a' },
        { role: 'assistant', responseId: 'r', content: 'answer' },
        { role: 'user', content: 'next' },
      ],
      [{ responseId: 'r', model: 'demo', adapterKind: 'openai-compatible', turns: [first.finish()!, last.finish()!] }],
    )
    const prepared = await previewChatRequest(preset, { messages, tools: [toolDef] }, { apiKey: 'sk' })
    expect((prepared.body.messages as Record<string, unknown>[]).map(m => m.reasoning_content)).toEqual([
      'look up',
      undefined,
      'summarize',
      undefined,
    ])
  })

  test('serializes assistant toolCalls and tool results onto the wire', async () => {
    const { fetchImpl, calls } = captureFetch(
      jsonResponse({ choices: [{ message: { role: 'assistant', content: 'final' } }] }),
    )
    const convo: AdapterChatMessage[] = [
      { role: 'user', content: 'find x' },
      {
        role: 'assistant',
        content: 'checking',
        toolCalls: [{ id: 'c1', name: 'search', arguments: '{"q":"x"}' }],
      },
      { role: 'tool', content: 'result text', toolCallId: 'c1', name: 'search' },
    ]
    await sendChatRequest(makePreset(), { messages: convo, tools: [toolDef], fetchImpl }, { apiKey: 'sk' })
    const wire = calls[0].body.messages as Array<Record<string, unknown>>
    expect(wire[1]).toEqual({
      role: 'assistant',
      content: 'checking',
      tool_calls: [{ id: 'c1', type: 'function', function: { name: 'search', arguments: '{"q":"x"}' } }],
    })
    expect(wire[2]).toEqual({ role: 'tool', content: 'result text', name: 'search', tool_call_id: 'c1' })
  })

  test('parses tool_calls (including parallel) from the response', async () => {
    const { fetchImpl } = captureFetch(
      jsonResponse({
        choices: [
          {
            message: {
              role: 'assistant',
              content: '',
              tool_calls: [
                { id: 'a', type: 'function', function: { name: 'alpha', arguments: '{"n":1}' } },
                { id: 'b', type: 'function', function: { name: 'beta', arguments: '{}' } },
              ],
            },
            finish_reason: 'tool_calls',
          },
        ],
      }),
    )
    const result = await sendChatRequest(
      makePreset(),
      { messages: userMessages, tools: [toolDef], fetchImpl },
      { apiKey: 'sk' },
    )
    expect(result.toolCalls).toEqual([
      { id: 'a', name: 'alpha', arguments: '{"n":1}' },
      { id: 'b', name: 'beta', arguments: '{}' },
    ])
  })

  test('resends an assistant turn verbatim via providerEcho (preserves reasoning_details)', async () => {
    const rawAssistant = {
      role: 'assistant',
      content: 'thinking out loud',
      tool_calls: [{ id: 't1', type: 'function', function: { name: 'a', arguments: '{}' } }],
      reasoning_details: [{ type: 'reasoning.text', text: 'chain', id: 'r1' }],
    }
    const { fetchImpl, calls } = captureFetch(
      jsonResponse({ choices: [{ message: { role: 'assistant', content: 'done' } }] }),
    )
    await sendChatRequest(
      makePreset(),
      {
        messages: [
          { role: 'user', content: 'q' },
          {
            role: 'assistant',
            content: 'thinking out loud',
            toolCalls: [{ id: 't1', name: 'a', arguments: '{}' }],
            providerEcho: rawAssistant,
          },
          { role: 'tool', content: 'r', toolCallId: 't1', name: 'a' },
        ],
        tools: [toolDef],
        fetchImpl,
      },
      { apiKey: 'sk' },
    )
    const wire = calls[0].body.messages as Array<Record<string, unknown>>
    expect(wire[1]).toEqual(rawAssistant)
  })

  test('round-trips Gemini thought signature via extra_content (OpenRouter)', async () => {
    const { fetchImpl } = captureFetch(
      jsonResponse({
        choices: [
          {
            message: {
              role: 'assistant',
              content: '',
              tool_calls: [
                {
                  id: 'g1',
                  type: 'function',
                  function: { name: 'search', arguments: '{}' },
                  extra_content: { google: { thought_signature: 'SIG-XYZ' } },
                },
              ],
            },
          },
        ],
      }),
    )
    const result = await sendChatRequest(
      makePreset(),
      { messages: userMessages, tools: [toolDef], fetchImpl },
      { apiKey: 'sk' },
    )
    expect(result.toolCalls).toEqual([{ id: 'g1', name: 'search', arguments: '{}', signature: 'SIG-XYZ' }])
    const { fetchImpl: fetchImpl2, calls } = captureFetch(
      jsonResponse({ choices: [{ message: { role: 'assistant', content: 'done' } }] }),
    )
    await sendChatRequest(
      makePreset(),
      {
        messages: [
          { role: 'user', content: 'q' },
          {
            role: 'assistant',
            content: '',
            toolCalls: [{ id: 'g1', name: 'search', arguments: '{}', signature: 'SIG-XYZ' }],
          },
          { role: 'tool', content: 'r', toolCallId: 'g1', name: 'search' },
        ],
        tools: [toolDef],
        fetchImpl: fetchImpl2,
      },
      { apiKey: 'sk' },
    )
    const wire = calls[0].body.messages as Array<Record<string, unknown>>
    expect(wire[1].tool_calls).toEqual([
      {
        id: 'g1',
        type: 'function',
        function: { name: 'search', arguments: '{}' },
        extra_content: { google: { thought_signature: 'SIG-XYZ' } },
      },
    ])
  })
})

describe('vision (Stage 3)', () => {
  test('serializes a user image as a content-part array with text + image_url', async () => {
    const { fetchImpl, calls } = captureFetch(jsonResponse({ choices: [{ message: { content: 'ok' } }] }))
    await sendChatRequest(
      makePreset(),
      {
        messages: [
          {
            role: 'user',
            content: 'what is this',
            images: [{ kind: 'image', base64: 'AAAA', mime: 'image/jpeg' }],
          },
        ],
        fetchImpl,
      },
      { apiKey: 'sk' },
    )
    const wire = calls[0].body.messages as Array<Record<string, unknown>>
    expect(wire[0]).toEqual({
      role: 'user',
      content: [
        { type: 'text', text: 'what is this' },
        { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } },
      ],
    })
  })
})

describe('reasoning display (Stage 4a)', () => {
  test.each(['deepseek', 'ollama-cloud'])('gates DeepSeek reasoning for %s', async providerBaseId => {
    const direct = providerBaseId === 'deepseek'
    const modelId = direct ? 'opaque-chat-model' : 'opaque-hosted-model'
    const profileSnapshot = makeSnapshot({ providerBaseId, modelId })
    if (!direct) {
      profileSnapshot.schema.push({
        key: 'customFlag_deepSeekThinkingOutput',
        type: 'boolean',
        label: 'deepSeekThinkingOutput',
        default: false,
      })
    }
    const userValues = direct ? { modelId } : {}
    const message = { content: 'answer', reasoning_content: 'hidden reasoning' }
    async function request(enabled: boolean) {
      const preset = makePreset({
        profileSnapshot,
        userValues: enabled ? { ...userValues, customFlag_deepSeekThinkingOutput: true } : userValues,
      })
      const { fetchImpl } = captureFetch(jsonResponse({ choices: [{ message }] }))
      return sendChat(fetchImpl, preset)
    }
    expect((await request(false)).reasoning).toBeUndefined()
    expect((await request(true)).reasoning).toEqual([{ text: 'hidden reasoning' }])
  })

  test('uses think tags when enabled DeepSeek output has no native reasoning field', async () => {
    const { fetchImpl } = captureFetch(
      jsonResponse({ choices: [{ message: { content: '<think>fallback reasoning</think>visible answer' } }] }),
    )
    const result = await sendChat(
      fetchImpl,
      makePreset({ userValues: { modelId: 'deepseek-chat', customFlag_deepSeekThinkingOutput: true } }),
    )
    expect(result.reasoning).toEqual([{ text: 'fallback reasoning' }])
    expect(result.text).toBe('visible answer')
  })
})

describe('previewChatRequest (no network)', () => {
  test('uses the Images API body and parses generated GPT Image data', async () => {
    const preset = makePreset({
      profileSnapshot: makeSnapshot({
        providerBaseId: 'openai',
        endpoint: {
          kind: 'static',
          url: 'https://api.openai.com/v1/images/generations',
        },
        modelId: 'gpt-image-2',
        capabilities: ['image-output'],
      }),
      userValues: { modelId: 'gpt-image-2' },
    })
    const { fetchImpl, calls } = captureFetch(jsonResponse({ data: [{ b64_json: 'PNGDATA' }] }))
    const response = await sendChatRequest(
      preset,
      {
        messages: [
          { role: 'system', content: 'old context' },
          { role: 'user', content: 'draw a cat' },
        ],
        fetchImpl,
      },
      { apiKey: 'sk' },
    )
    expect(calls[0].body).toEqual({
      model: 'gpt-image-2',
      prompt: 'draw a cat',
    })
    expect(response.media).toEqual([{ kind: 'image', mime: 'image/png', base64: 'PNGDATA' }])
  })

  test.each([
    ['moonshotai', 'opaque-chat-model', 'partial'],
    ['deepseek', 'opaque-chat-model', 'prefix'],
  ] as const)(
    'automatically applies the %s provider assistant-prefill extension for current profiles',
    async (providerBaseId, modelId, extension) => {
      const prepared = await previewChatRequest(
        makePreset({ profileSnapshot: makeSnapshot({ providerBaseId, modelId }), userValues: { modelId } }),
        {
          messages: [
            { role: 'assistant', content: 'Earlier assistant turn' },
            { role: 'user', content: 'Continue with this prefix' },
            { role: 'assistant', content: 'Answer: ' },
          ],
        },
        { apiKey: 'sk' },
      )
      const messages = prepared.body.messages as Array<Record<string, unknown>>
      expect(messages[0]).not.toHaveProperty(extension)
      expect(messages[2]).toMatchObject({ role: 'assistant', content: 'Answer: ', [extension]: true })
    },
  )

  test.each([
    { prefill: true, url: 'https://api.deepseek.com/beta/chat/completions' },
    { prefill: false, url: 'https://api.deepseek.com/chat/completions' },
  ])('selects the direct DeepSeek endpoint with assistant prefill=$prefill', async ({ prefill, url }) => {
    const messages: AdapterChatMessage[] = [{ role: 'user', content: 'Continue this' }]
    if (prefill) messages.push({ role: 'assistant', content: 'Answer: ' })
    const preset = makePreset({
      profileSnapshot: makeSnapshot({
        providerBaseId: 'deepseek',
        endpoint: { kind: 'static', url: 'https://api.deepseek.com/chat/completions' },
      }),
      userValues: { modelId: 'deepseek-chat' },
    })
    const prepared = await previewChatRequest(preset, { messages }, { apiKey: 'sk' })
    expect(prepared.url).toBe(url)
  })

  test('keeps text between thoughts and sends reasoning for earlier K3 turns', async () => {
    const preset = makePreset({ userValues: { modelId: 'moonshotai/kimi-k3' } })
    const history = parseChatMLCore(
      '<|im_start|>assistant A<Thoughts>x<Thoughts>y</Thoughts></Thoughts>\n\nB<Thoughts>z</Thoughts>C<|im_end|><|im_start|>user Next',
      text => text,
    )!
    const messages = await expandAdapterMessages(
      history,
      undefined,
      false,
      compileModelPreset(preset).behavior.reasoningInput,
    )
    const prepared = await previewChatRequest(preset, { messages }, { apiKey: 'sk' })
    expect(prepared.body.messages).toEqual([
      { role: 'assistant', content: 'ABC', reasoning_content: 'x<Thoughts>y</Thoughts>\nz' },
      { role: 'user', content: 'Next' },
    ])
  })

  test('sends saved reasoning_content only for an enabled final DeepSeek prefill', async () => {
    const prepared = await previewChatRequest(
      makePreset({
        profileSnapshot: makeSnapshot({
          providerBaseId: 'deepseek',
          modelId: 'opaque-chat-model',
        }),
        userValues: {
          modelId: 'opaque-chat-model',
          customFlag_deepSeekThinkingInput: true,
        },
      }),
      {
        messages: [
          { role: 'assistant', content: 'Earlier', reasoning: [{ text: 'ignore me' }] },
          { role: 'user', content: 'Continue' },
          {
            role: 'assistant',
            content: 'Answer: ',
            reasoning: [{ text: 'first thought' }, { text: 'second thought' }],
          },
        ],
      },
      { apiKey: 'sk' },
    )
    const messages = prepared.body.messages as Array<Record<string, unknown>>
    expect(messages[0]).not.toHaveProperty('reasoning_content')
    expect(messages[2]).toMatchObject({ prefix: true, reasoning_content: 'first thought\nsecond thought' })
  })
})

test('replays stored Gemini reasoning and tool signatures with edited history', async () => {
  const details = [
    { type: 'reasoning.text', text: 'thinking', format: 'google-gemini-v1', index: 0 },
    { type: 'reasoning.encrypted', data: 'opaque reasoning', format: 'google-gemini-v1', index: 1 },
  ]
  const collector = createThoughtSignatureCollector('openai-compatible')
  collector.add({
    choices: [
      {
        delta: {
          reasoning_details: [details[0]],
          tool_calls: [{ index: 0, id: 'call', function: { name: 'search', arguments: '{"q":' } }],
        },
      },
    ],
  })
  collector.add({
    choices: [
      {
        delta: {
          reasoning_details: [details[1]],
          tool_calls: [
            {
              index: 0,
              function: { arguments: '"x"}' },
              extra_content: { google: { thought_signature: 'tool signature' } },
            },
          ],
        },
      },
    ],
  })
  const final = createThoughtSignatureCollector('openai-compatible')
  final.add({
    choices: [
      {
        message: {
          content: 'original answer',
          extra_content: { google: { thought_signature: 'final signature' } },
        },
      },
    ],
  })
  const messages = await expandAdapterMessages(
    [{ role: 'assistant', memo: 'response', content: '<tool_call>call</tool_call>edited answer' }],
    async () => ({
      call: { id: 'call', name: 'search', arg: { q: 'x' } },
      response: [{ type: 'text', text: 'result' }],
    }),
  )
  const restored = restoreThoughtSignatures(messages, [
    {
      responseId: 'response',
      adapterKind: 'openai-compatible',
      model: 'demo-fast',
      turns: [collector.finish()!, final.finish()!],
    },
  ])
  const prepared = await previewChatRequest(makePreset(), { messages: restored }, { apiKey: 'test' })
  expect(prepared.body.messages).toEqual([
    {
      role: 'assistant',
      content: '',
      reasoning_details: details,
      tool_calls: [
        {
          id: 'call',
          type: 'function',
          function: { name: 'search', arguments: '{"q":"x"}' },
          extra_content: { google: { thought_signature: 'tool signature' } },
        },
      ],
    },
    { role: 'tool', name: 'search', content: 'result', tool_call_id: 'call' },
    {
      role: 'assistant',
      content: 'edited answer',
      extra_content: { google: { thought_signature: 'final signature' } },
    },
  ])
})
