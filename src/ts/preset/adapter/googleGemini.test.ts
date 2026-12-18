// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createTestModelPreset, createTestProfileSnapshot } from './__testFixtures'
import { captureFetch, collectStream, jsonResponse, sseResponse } from './__testDecodingFetch'
import { resetGeminiContextCacheRuntime } from '../cache/geminiContextCache'
import { resetGeminiCacheWiringRuntime, settleGeminiCacheTasks } from '../cache/geminiCacheWiring'
import type { ModelPreset, ResolvedModelProfileSnapshot } from '../types'
import { sendGoogleChatRequest, streamGoogleChatRequest } from './googleGemini'
import {
  createThoughtSignatureCollector,
  restoreThoughtSignatures,
  type ThoughtSignatureContext,
} from './thoughtSignatures'
import { decodeAdapterResponseBody } from './responseDecoder'
import { createDecodedChatProjection } from './decodedEvents'
import { expandAdapterMessages, toAdapterMessage } from '../../process/request/modelPresetMessages'
import { formatPresetMessages } from '../../process/request/formatMessages'
import type { AdapterCacheContext, AdapterChatMessage } from './types'
import { compileModelPreset } from '../runtime/compilePreset'

// Minimal service-account fixture; server transport resolves signing credentials.
const VERTEX_SA_JSON = JSON.stringify({
  type: 'service_account',
  project_id: 'my-proj',
  private_key_id: 'kid-1',
  private_key: '-----BEGIN PRIVATE KEY-----\nMIIBVwIB...\n-----END PRIVATE KEY-----\n',
  client_email: 'svc@my-proj.iam.gserviceaccount.com',
  client_id: '1',
  token_uri: 'https://oauth2.googleapis.com/token',
})

function makeSnapshot(overrides: Partial<ResolvedModelProfileSnapshot> = {}): ResolvedModelProfileSnapshot {
  return {
    ...createTestProfileSnapshot({
      profileId: 'demo:google',
      providerBaseId: 'google',
      adapterKind: 'google-gemini',
      auth: { kind: 'x-goog-api-key', fields: ['apiKey'] },
      endpoint: { kind: 'static', url: 'https://demo.test/v1beta/models' },
      modelId: 'gemini-demo',
    }),
    ...overrides,
  }
}

function makePreset(overrides: Partial<ModelPreset> = {}): ModelPreset {
  return createTestModelPreset({
    id: 'preset-google',
    name: 'Gemini',
    profileSnapshot: makeSnapshot(),
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  })
}

const messagesWithSystem: AdapterChatMessage[] = [
  { role: 'system', content: 'You are factual.' },
  { role: 'user', content: 'Hi' },
]

function sendChat(fetchImpl: typeof fetch, preset = makePreset()) {
  return sendGoogleChatRequest(preset, { messages: messagesWithSystem, fetchImpl }, { apiKey: 'k' })
}

function streamChat(fetchImpl: typeof fetch, preset = makePreset()) {
  return streamGoogleChatRequest(preset, { messages: messagesWithSystem, fetchImpl }, { apiKey: 'k' })
}

async function sendCompiledGeminiRequest(
  promptMessages: Parameters<typeof formatPresetMessages>[0],
  db: Parameters<typeof formatPresetMessages>[2],
) {
  const preset = makePreset({ foldSystemPrompt: false, keepFirstSystemPrompt: false })
  const compiled = compileModelPreset(preset)
  const formatted = formatPresetMessages(structuredClone(promptMessages), compiled.behavior, db)
  const { fetchImpl, calls } = captureFetch(jsonResponse({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }))
  await sendGoogleChatRequest(
    preset,
    { messages: formatted.map(message => toAdapterMessage(message)), fetchImpl },
    { apiKey: 'k' },
  )
  return { body: calls[0].body, formatted }
}

describe('Gemini compiled system prompt formatting', () => {
  test.each([
    ['user', '', 'user', 'Late instruction.', 'Reminder: be concise.'],
    ['assistant', '', 'model', 'Late instruction.', 'Reminder: be concise.'],
    ['user', 'Instruction: {{slot}}', 'user', 'Instruction: Late instruction.', 'Instruction: Reminder: be concise.'],
  ] as const)(
    'keeps leading systems native for replacement role %s with template %s',
    async (systemRoleReplacement, systemContentReplacement, expectedRole, lateInstruction, reminder) => {
      const { body, formatted } = await sendCompiledGeminiRequest(
        [
          { role: 'system', content: 'Be helpful.' },
          { role: 'system', content: 'Follow the safety rules.', cachePoint: true },
          { role: 'user', content: 'Question?' },
          { role: 'assistant', content: 'Earlier answer.' },
          { role: 'system', content: 'Late instruction.' },
          { role: 'system', content: 'Reminder: be concise.' },
        ],
        { systemRoleReplacement, systemContentReplacement },
      )
      expect(formatted[0].cachePoint).toBe(true)
      expect(body.systemInstruction).toEqual({
        parts: [{ text: 'Be helpful.\n\nFollow the safety rules.' }],
      })
      expect(body.contents).toEqual([
        { role: 'user', parts: [{ text: 'Question?' }] },
        { role: 'model', parts: [{ text: 'Earlier answer.' }] },
        { role: expectedRole, parts: [{ text: lateInstruction }] },
        { role: expectedRole, parts: [{ text: reminder }] },
      ])
    },
  )
})

describe('sendGoogleChatRequest (non-stream)', () => {
  test('embeds modelId in URL path, uses x-goog-api-key, and sends contents + systemInstruction', async () => {
    const { fetchImpl, calls } = captureFetch(
      jsonResponse({
        candidates: [
          {
            content: { parts: [{ text: 'hello' }], role: 'model' },
            finishReason: 'STOP',
          },
        ],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2, totalTokenCount: 12 },
      }),
    )
    const result = await sendGoogleChatRequest(
      makePreset(),
      { messages: messagesWithSystem, fetchImpl },
      { apiKey: 'goog-test' },
    )
    expect(result.text).toBe('hello')
    expect(result.finishReason).toBe('STOP')
    expect(result.usage).toEqual({ promptTokens: 10, completionTokens: 2, totalTokens: 12 })
    expect(calls[0].url).toBe('https://demo.test/v1beta/models/gemini-demo:generateContent')
    expect(calls[0].headers['x-goog-api-key']).toBe('goog-test')
    expect(calls[0].body.model).toBeUndefined()
    expect(calls[0].body.contents).toEqual([{ role: 'user', parts: [{ text: 'Hi' }] }])
    expect(calls[0].body.systemInstruction).toEqual({
      parts: [{ text: 'You are factual.' }],
    })
  })

  test('maps assistant role to model and merges multi-part text in candidate content', async () => {
    const { fetchImpl, calls } = captureFetch(
      jsonResponse({
        candidates: [
          {
            content: {
              parts: [{ text: 'a ' }, { text: 'b' }],
              role: 'model',
            },
          },
        ],
      }),
    )
    const result = await sendGoogleChatRequest(
      makePreset(),
      {
        messages: [
          { role: 'user', content: 'q' },
          { role: 'assistant', content: 'r' },
          { role: 'user', content: 'q2' },
        ],
        fetchImpl,
      },
      { apiKey: 'k' },
    )
    expect(result.text).toBe('a b')
    expect(calls[0].body.contents).toEqual([
      { role: 'user', parts: [{ text: 'q' }] },
      { role: 'model', parts: [{ text: 'r' }] },
      { role: 'user', parts: [{ text: 'q2' }] },
    ])
  })

  test('parses functionCall (with thoughtSignature) and thought parts from response', async () => {
    const { fetchImpl } = captureFetch(
      jsonResponse({
        candidates: [
          {
            content: {
              parts: [
                { text: 'reasoning', thought: true, thoughtSignature: 'TS' },
                { text: 'visible' },
                { functionCall: { name: 'search', args: { q: 'x' } }, thoughtSignature: 'FS' },
              ],
            },
          },
        ],
      }),
    )
    const result = await sendGoogleChatRequest(
      makePreset(),
      { messages: [{ role: 'user', content: 'q' }], tools: [{ name: 'search', parameters: {} }], fetchImpl },
      { apiKey: 'k' },
    )
    expect(result.text).toBe('visible')
    expect(result.toolCalls).toMatchObject([{ name: 'search', arguments: '{"q":"x"}', signature: 'FS' }])
    expect(result.reasoning).toEqual([{ text: 'reasoning', signature: 'TS' }])
  })

  test('resends model parts verbatim via providerEcho (preserves text-part thoughtSignature)', async () => {
    // Gemini may attach a signature to a text part as well as a function call.
    const rawParts = [
      { text: 'visible answer', thoughtSignature: 'TS-on-text' },
      { functionCall: { name: 'a', args: {} }, thoughtSignature: 'FS' },
    ]
    const { fetchImpl, calls } = captureFetch(
      jsonResponse({ candidates: [{ content: { parts: [{ text: 'done' }] } }] }),
    )
    await sendGoogleChatRequest(
      makePreset(),
      {
        messages: [
          { role: 'user', content: 'q' },
          {
            role: 'assistant',
            content: 'visible answer',
            toolCalls: [{ id: '', name: 'a', arguments: '{}', signature: 'FS' }],
            providerEcho: rawParts,
          },
          { role: 'tool', content: 'r', toolCallId: '', name: 'a' },
        ],
        tools: [{ name: 'a', parameters: {} }],
        fetchImpl,
      },
      { apiKey: 'k' },
    )
    const contents = calls[0].body.contents as Array<Record<string, unknown>>
    expect(contents[1]).toEqual({ role: 'model', parts: rawParts })
  })
})

describe('streamGoogleChatRequest', () => {
  test('yields accumulating textDelta from candidates parts and captures finishReason+usage', async () => {
    const { fetchImpl, calls } = captureFetch(
      sseResponse([
        'data: {"candidates":[{"content":{"parts":[{"text":"He"}],"role":"model"}}]}\n\n',
        'data: {"candidates":[{"content":{"parts":[{"text":"llo"}],"role":"model"}}]}\n\n',
        'data: {"candidates":[{"content":{"parts":[]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":3,"candidatesTokenCount":1,"totalTokenCount":4}}\n\n',
      ]),
    )
    const { text, finishReason, usage } = await collectStream(streamChat(fetchImpl))
    expect(text).toBe('Hello')
    expect(finishReason).toBe('STOP')
    expect(usage).toEqual({ promptTokens: 3, completionTokens: 1, totalTokens: 4 })
    expect(calls[0].url).toBe('https://demo.test/v1beta/models/gemini-demo:streamGenerateContent?alt=sse')
    expect(calls[0].headers.Accept).toBe('text/event-stream')
  })

  test('stream promptFeedback.blockReason throws invalid-request mid-stream', async () => {
    const { fetchImpl } = captureFetch(
      sseResponse([
        'data: {"promptFeedback":{"blockReason":"SAFETY","blockReasonMessage":"Blocked due to safety policy."}}\n\n',
      ]),
    )
    const gen = streamChat(fetchImpl)
    await expect(gen.next()).rejects.toMatchObject({
      kind: 'invalid-request',
      retryable: false,
      fallbackEligible: false,
      message: 'Gemini blocked the prompt: Blocked due to safety policy.',
    })
  })
})

describe('vision (Stage 3)', () => {
  test.each([
    { content: 'look', mime: 'image/webp', base64: 'CCCC', textParts: [{ text: 'look' }] },
    { content: '', mime: 'image/png', base64: 'DD', textParts: [] },
  ])('sends inlineData and omits empty text for $mime', async ({ content, mime, base64, textParts }) => {
    const { fetchImpl, calls } = captureFetch(jsonResponse({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }))
    const messages: AdapterChatMessage[] = [{ role: 'user', content, images: [{ kind: 'image', base64, mime }] }]
    await sendGoogleChatRequest(makePreset(), { messages, fetchImpl }, { apiKey: 'k' })
    expect(calls[0].body.contents).toEqual([
      { role: 'user', parts: [...textParts, { inlineData: { mimeType: mime, data: base64 } }] },
    ])
  })

  test('sends enabled audio/video inlineData and requests generated audio', async () => {
    const { fetchImpl, calls } = captureFetch(jsonResponse({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }))
    await sendGoogleChatRequest(
      makePreset({
        userValues: {
          modelId: 'gemini-media',
          customFlag_hasAudioOutput: true,
        },
      }),
      {
        messages: [
          {
            role: 'user',
            content: 'listen',
            media: [
              { kind: 'audio', base64: 'AA', mime: 'audio/wav' },
              { kind: 'video', base64: 'VV', mime: 'video/mp4' },
            ],
          },
        ],
        fetchImpl,
      },
      { apiKey: 'k' },
    )
    const contents = calls[0].body.contents as Array<Record<string, unknown>>
    expect(contents[0]).toEqual({
      role: 'user',
      parts: [
        { text: 'listen' },
        { inlineData: { mimeType: 'audio/wav', data: 'AA' } },
        { inlineData: { mimeType: 'video/mp4', data: 'VV' } },
      ],
    })
    expect(calls[0].body.generationConfig).toMatchObject({ responseModalities: ['TEXT', 'AUDIO'] })
  })
})

describe('context caching wiring', () => {
  beforeEach(() => {
    localStorage.clear()
    resetGeminiContextCacheRuntime()
    resetGeminiCacheWiringRuntime()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  function makeCacheContext(fetchImpl: typeof fetch): AdapterCacheContext {
    return {
      promptCaching: { enabled: true },
      chatKey: 'chat-1',
      task: 'model',
      presetId: 'preset-google',
      fetchImpl,
    }
  }

  function routedFetch(chatResponse: () => Response) {
    let created = 0
    return captureFetch(({ url, method }) => {
      if (url.includes('/cachedContents')) {
        if (method === 'POST') {
          created++
          return jsonResponse({ name: `cachedContents/created-${created}` })
        }
        return jsonResponse({})
      }
      return chatResponse()
    })
  }

  function chatJson(promptTokenCount: number): () => Response {
    return () =>
      jsonResponse({
        candidates: [{ content: { parts: [{ text: 'ok' }], role: 'model' }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount, candidatesTokenCount: 2, totalTokenCount: promptTokenCount + 2 },
      })
  }
  const turnOneMessages: AdapterChatMessage[] = [
    { role: 'system', content: 'You are factual.' },
    { role: 'user', content: 'turn 1', cachePoint: true },
    { role: 'assistant', content: 'reply 1' },
    { role: 'user', content: 'turn 2' },
  ]
  const turnTwoMessages: AdapterChatMessage[] = [
    ...turnOneMessages,
    { role: 'assistant', content: 'reply 2' },
    { role: 'user', content: 'turn 3' },
  ]

  function sendCached(fetchImpl: typeof fetch, messages: AdapterChatMessage[], preset = makePreset(), apiKey = 'k') {
    return sendGoogleChatRequest(preset, { messages, fetchImpl, cache: makeCacheContext(fetchImpl) }, { apiKey })
  }

  test('first turn sends uncached, then creates the cache through the cache fetch in the background', async () => {
    const chat = routedFetch(chatJson(10_000))
    const cache = routedFetch(chatJson(10_000))
    await sendGoogleChatRequest(
      makePreset(),
      { messages: turnOneMessages, fetchImpl: chat.fetchImpl, cache: makeCacheContext(cache.fetchImpl) },
      { apiKey: 'k' },
    )
    expect(chat.calls[0].body.cachedContent).toBeUndefined()
    expect(chat.calls[0].body.contents).toHaveLength(3)
    expect(chat.calls[0].body.systemInstruction).toBeDefined()
    await settleGeminiCacheTasks()
    expect(chat.calls).toHaveLength(1)
    expect(cache.calls).toHaveLength(1)
    expect(cache.calls[0].method).toBe('POST')
    expect(cache.calls[0].url).toBe('https://demo.test/v1beta/cachedContents')
    expect(cache.calls[0].headers['x-goog-api-key']).toBe('k')
    expect(cache.calls[0].body).toEqual({
      model: 'models/gemini-demo',
      ttl: '600s',
      systemInstruction: { parts: [{ text: 'You are factual.' }] },
      contents: [{ role: 'user', parts: [{ text: 'turn 1' }] }],
    })
  })

  test('a model without explicit caching stops cache creation until the preset switches models', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { fetchImpl } = routedFetch(chatJson(10_000))
    let creates = 0
    const unsupported: typeof fetch = async () => {
      creates++
      return jsonResponse(
        {
          error: {
            code: 400,
            status: 'INVALID_ARGUMENT',
            message: 'Model `gemini-demo` does not support explicit context caching.',
          },
        },
        { status: 400 },
      )
    }
    const send = async (messages: AdapterChatMessage[], modelId = 'gemini-demo') => {
      await sendGoogleChatRequest(
        makePreset({ userValues: { modelId } }),
        { messages, fetchImpl, cache: makeCacheContext(unsupported) },
        { apiKey: 'k' },
      )
      await settleGeminiCacheTasks()
    }
    await send(turnOneMessages)
    await send(turnTwoMessages)
    expect(creates).toBe(1)
    await send(turnTwoMessages, 'gemini-other')
    expect(creates).toBe(2)
  })

  function makeVertexPreset(): ModelPreset {
    return makePreset({
      profileSnapshot: makeSnapshot({
        providerBaseId: 'vertex-gemini-native',
        auth: { kind: 'google-service-account', fields: ['serviceAccountJson'] },
        endpoint: {
          kind: 'static',
          url: 'https://aiplatform.googleapis.com/v1/projects/my-proj/locations/global/publishers/google/models',
        },
      }),
    })
  }

  test('Vertex: cachedContents URL is location-rooted and the create model is the full resource path', async () => {
    const { fetchImpl, calls } = routedFetch(chatJson(10_000))
    await sendCached(fetchImpl, turnOneMessages, makeVertexPreset(), VERTEX_SA_JSON)
    expect(calls[0].url).toBe(
      'https://aiplatform.googleapis.com/v1/projects/my-proj/locations/global' +
        '/publishers/google/models/gemini-demo:generateContent',
    )
    expect(calls[0].headers['Authorization']).toBe('Bearer [server-auth]')
    await settleGeminiCacheTasks()
    expect(calls).toHaveLength(2)
    expect(calls[1].method).toBe('POST')
    expect(calls[1].url).toBe('https://aiplatform.googleapis.com/v1/projects/my-proj/locations/global/cachedContents')
    expect(calls[1].headers['Authorization']).toBe('Bearer [server-auth]')
    expect(calls[1].body).toEqual({
      model: 'projects/my-proj/locations/global/publishers/google/models/gemini-demo',
      ttl: '600s',
      systemInstruction: { parts: [{ text: 'You are factual.' }] },
      contents: [{ role: 'user', parts: [{ text: 'turn 1' }] }],
    })
  })

  test('second turn applies the cache: cachedContent + suffix only, systemInstruction stripped', async () => {
    const { fetchImpl, calls } = routedFetch(chatJson(10_000))
    await sendCached(fetchImpl, turnOneMessages)
    await settleGeminiCacheTasks()
    expect(calls).toHaveLength(2)
    await sendCached(fetchImpl, turnTwoMessages)
    expect(calls[2].body.cachedContent).toBe('cachedContents/created-1')
    expect(calls[2].body.contents).toEqual([
      { role: 'model', parts: [{ text: 'reply 1' }] },
      { role: 'user', parts: [{ text: 'turn 2' }] },
      { role: 'model', parts: [{ text: 'reply 2' }] },
      { role: 'user', parts: [{ text: 'turn 3' }] },
    ])
    expect(calls[2].body.systemInstruction).toBeUndefined()
    await settleGeminiCacheTasks()
    expect(calls).toHaveLength(3)
  })

  test('a prefix edit invalidates: stale cache deleted, request uncached, cache recreated', async () => {
    const { fetchImpl, calls } = routedFetch(chatJson(10_000))
    await sendCached(fetchImpl, turnOneMessages)
    await settleGeminiCacheTasks()
    expect(calls).toHaveLength(2)
    const editedMessages: AdapterChatMessage[] = [
      { role: 'system', content: 'You are factual.' },
      { role: 'user', content: 'turn 1 EDITED', cachePoint: true },
      { role: 'assistant', content: 'reply 1' },
      { role: 'user', content: 'turn 2' },
    ]
    await sendCached(fetchImpl, editedMessages)
    await settleGeminiCacheTasks()
    expect(calls).toHaveLength(5)
    const remove = calls.find(c => c.method === 'DELETE')
    expect(remove?.url).toBe('https://demo.test/v1beta/cachedContents/created-1')
    const chat = calls.find((c, i) => i >= 2 && c.url.includes(':generateContent'))
    expect(chat?.body.cachedContent).toBeUndefined()
    expect(chat?.body.contents).toHaveLength(3)
    const recreate = calls.find((c, i) => i >= 2 && c.method === 'POST' && c.url.endsWith('/cachedContents'))
    expect(recreate?.body.contents).toEqual([{ role: 'user', parts: [{ text: 'turn 1 EDITED' }] }])
  })
  const systemOnlyCachePoint: AdapterChatMessage[] = [
    { role: 'system', content: 'You are factual.', cachePoint: true },
    { role: 'user', content: 'turn 1' },
  ]

  test('a system-only cachePoint caches the systemInstruction, then applies it with full contents', async () => {
    const { fetchImpl, calls } = routedFetch(chatJson(10_000))
    await sendCached(fetchImpl, systemOnlyCachePoint)
    await settleGeminiCacheTasks()
    expect(calls).toHaveLength(2)
    expect(calls[1].body).toEqual({
      model: 'models/gemini-demo',
      ttl: '600s',
      systemInstruction: { parts: [{ text: 'You are factual.' }] },
      contents: [],
    })
    const turnTwo: AdapterChatMessage[] = [
      { role: 'system', content: 'You are factual.', cachePoint: true },
      { role: 'user', content: 'turn 1' },
      { role: 'assistant', content: 'reply 1' },
      { role: 'user', content: 'turn 2' },
    ]
    await sendCached(fetchImpl, turnTwo)
    expect(calls[2].body.cachedContent).toBe('cachedContents/created-1')
    expect(calls[2].body.systemInstruction).toBeUndefined()
    expect(calls[2].body.contents).toEqual([
      { role: 'user', parts: [{ text: 'turn 1' }] },
      { role: 'model', parts: [{ text: 'reply 1' }] },
      { role: 'user', parts: [{ text: 'turn 2' }] },
    ])
  })

  test.each([403, 404] as const)(
    'retries an applied cache rejected with HTTP %i without cachedContent',
    async status => {
      const createdName = 'cachedContents/evicted-1'
      const { fetchImpl, calls } = captureFetch(({ url, method, body }) => {
        if (url.includes('/cachedContents')) {
          if (method === 'POST') return jsonResponse({ name: createdName })
          return jsonResponse({})
        }
        if (body.cachedContent) return jsonResponse({ error: { message: 'cache not found' } }, { status })
        return chatJson(10_000)()
      })
      await sendCached(fetchImpl, turnOneMessages)
      await settleGeminiCacheTasks()
      expect(calls.some(c => c.method === 'POST')).toBe(true)
      const result = await sendCached(fetchImpl, turnTwoMessages)
      expect(result.text).toBe('ok')
      const turn2Chats = calls.filter((c, i) => i >= 2 && c.url.includes(':generateContent'))
      expect(turn2Chats).toHaveLength(2)
      expect(turn2Chats[0].body.cachedContent).toBe(createdName)
      expect(turn2Chats[1].body.cachedContent).toBeUndefined()
    },
  )

  test('parses cachedContentTokenCount into usage.cachedTokens', async () => {
    const { fetchImpl } = captureFetch(
      jsonResponse({
        candidates: [{ content: { parts: [{ text: 'ok' }], role: 'model' } }],
        usageMetadata: {
          promptTokenCount: 10,
          candidatesTokenCount: 2,
          totalTokenCount: 12,
          cachedContentTokenCount: 7,
        },
      }),
    )
    const result = await sendChat(fetchImpl)
    expect(result.usage).toEqual({ promptTokens: 10, completionTokens: 2, totalTokens: 12, cachedTokens: 7 })
  })
})

describe('persisted Gemini thought context', () => {
  test('keeps an empty signature part through edits and reverts using the response UUID', async () => {
    let context: ThoughtSignatureContext | undefined
    const projection = createDecodedChatProjection()
    await decodeAdapterResponseBody(
      { adapterKind: 'google-gemini', stream: true },
      new Response(
        [
          'data: {"candidates":[{"content":{"parts":[{"text":"original"}]}}]}\n\n',
          'data: {"candidates":[{"content":{"parts":[{"text":"","thoughtSignature":"opaque"}]}}]}\n\n',
        ].join(''),
      ).body!,
      event => projection.apply(event),
      value => {
        context = value
      },
    )
    expect(projection.content()).toBe('original')
    const records = [{ responseId: 'response', adapterKind: 'google-gemini', model: 'gemini-demo', turns: [context!] }]
    for (const text of ['edited by plugin', 'original']) {
      const history = formatPresetMessages(
        [
          { role: 'assistant', memo: 'branched-message', responseId: 'response', content: text },
          { role: 'assistant', memo: 'branched-message', responseId: 'new-response', content: 'original' },
          { role: 'user', content: 'next' },
        ],
        {
          foldSystemPrompt: false,
          keepFirstSystemPrompt: false,
          alternateRole: true,
          startWithUserInput: false,
        },
        {},
        new Set(['response']),
      )
      const messages = history.map(message => toAdapterMessage(message))
      const restored = restoreThoughtSignatures(messages, records)
      const { fetchImpl, calls } = captureFetch(
        jsonResponse({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }),
      )
      await sendGoogleChatRequest(makePreset(), { messages: restored, fetchImpl }, { apiKey: 'test' })
      expect(calls[0].body.contents).toEqual([
        { role: 'model', parts: [{ text }, { text: '', thoughtSignature: 'opaque' }] },
        { role: 'model', parts: [{ text: 'original' }] },
        { role: 'user', parts: [{ text: 'next' }] },
      ])
      expect(messages[0].thoughtContext).toBeUndefined()
    }
  })

  test('reports the context of complete frames when the journal is truncated', async () => {
    let context: ThoughtSignatureContext | undefined
    await expect(
      decodeAdapterResponseBody(
        { adapterKind: 'google-gemini', stream: true },
        new Response(
          [
            'data: {"candidates":[{"content":{"parts":[{"text":"","thoughtSignature":"opaque"}]}}]}\n\n',
            'data: {"candidates":[',
          ].join(''),
        ).body!,
        () => {},
        value => {
          context = value
        },
      ),
    ).rejects.toThrow()
    expect(context?.geminiParts).toEqual([{ text: '', thoughtSignature: 'opaque' }])
  })

  test('restores parallel and sequential tool rounds before their results', async () => {
    const responses = [
      [
        { text: 'reasoning', thought: true, thoughtSignature: 'thinking' },
        { functionCall: { name: 'search', args: { q: 'a' } }, thoughtSignature: 'first' },
        { functionCall: { name: 'search', args: { q: 'b' } } },
      ],
      [{ functionCall: { id: 'c', name: 'lookup', args: {} }, thoughtSignature: 'second' }],
      [{ text: 'original final', thoughtSignature: 'final' }],
    ]
    const turns = responses.map(parts => {
      const collector = createThoughtSignatureCollector('google-gemini')
      collector.add({ candidates: [{ content: { parts } }] })
      return collector.finish()!
    })
    const callsById = {
      a: { id: 'a', name: 'search', arg: { q: 'a' } },
      b: { id: 'b', name: 'search', arg: { q: 'b' } },
      c: { id: 'c', name: 'lookup', arg: {} },
    }
    const messages = await expandAdapterMessages(
      [
        {
          role: 'assistant',
          memo: 'branched-message',
          responseId: 'response',
          content:
            '<Thoughts>reasoning</Thoughts>looking<tool_call>a</tool_call><tool_call>b</tool_call><tool_call>c</tool_call>edited final',
        },
      ],
      async marker => {
        const id = marker.slice('<tool_call>'.length, -'</tool_call>'.length) as keyof typeof callsById
        return { call: callsById[id], response: [{ type: 'text', text: `result ${id}` }] }
      },
    )
    const restored = restoreThoughtSignatures(messages, [
      { responseId: 'response', adapterKind: 'google-gemini', model: 'gemini-demo', turns },
    ])
    const { fetchImpl, calls } = captureFetch(jsonResponse({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }))
    await sendGoogleChatRequest(makePreset(), { messages: restored, fetchImpl }, { apiKey: 'test' })
    expect(calls[0].body.contents).toEqual([
      {
        role: 'model',
        parts: [
          { text: 'reasoning', thought: true, thoughtSignature: 'thinking' },
          { text: 'looking' },
          { functionCall: { id: 'a', name: 'search', args: { q: 'a' } }, thoughtSignature: 'first' },
          { functionCall: { id: 'b', name: 'search', args: { q: 'b' } } },
        ],
      },
      {
        role: 'user',
        parts: [
          { functionResponse: { id: 'a', name: 'search', response: { result: 'result a' } } },
          { functionResponse: { id: 'b', name: 'search', response: { result: 'result b' } } },
        ],
      },
      {
        role: 'model',
        parts: [{ functionCall: { id: 'c', name: 'lookup', args: {} }, thoughtSignature: 'second' }],
      },
      {
        role: 'user',
        parts: [{ functionResponse: { id: 'c', name: 'lookup', response: { result: 'result c' } } }],
      },
      { role: 'model', parts: [{ text: 'edited final', thoughtSignature: 'final' }] },
    ])
  })
})
