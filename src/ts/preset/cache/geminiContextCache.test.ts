// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import {
  GEMINI_CACHE_INVALIDATION_LIMIT,
  buildGeminiCacheKey,
  computeGeminiCredentialFp,
  computeGeminiPrefixHash,
  decideGeminiCacheAfterResponse,
  deriveCachedContentsUrl,
  deriveGeminiCacheModel,
  evaluateGeminiCacheBeforeRequest,
  getGeminiCacheEntry,
  getGeminiCacheInvalidationCount,
  isGeminiCacheSessionDisabled,
  resetGeminiContextCacheRuntime,
  setGeminiCacheEntry,
  type GeminiCachePostResponseInput,
  type GeminiCachePreRequestInput,
  type GeminiCacheStateEntry,
  type ResolvedGeminiCacheConfig,
} from './geminiContextCache'
import { beginGeminiCacheTurn, resetGeminiCacheWiringRuntime, settleGeminiCacheTasks } from './geminiCacheWiring'
import type { AdapterCacheContext } from '../adapter/types'

const NOW = 1_750_000_000_000

function makeContents(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'model',
    parts: [{ text: `turn ${i}` }],
  }))
}

function makeEntry(overrides: Partial<GeminiCacheStateEntry> = {}): GeminiCacheStateEntry {
  const contents = makeContents(6)
  return {
    cacheName: 'cachedContents/abc123',
    modelId: 'gemini-demo',
    createdAt: NOW - 60_000,
    expiresAt: NOW + 300_000,
    boundaryIndex: 4,
    prefixHash: computeGeminiPrefixHash({ parts: [{ text: 'sys' }] }, contents, 4),
    promptTokensAtCreation: 10_000,
    credentialFp: 'fp-aaaa',
    ...overrides,
  }
}

function makePreInput(overrides: Partial<GeminiCachePreRequestInput> = {}): GeminiCachePreRequestInput {
  return {
    entry: makeEntry(),
    now: NOW,
    modelId: 'gemini-demo',
    credentialFp: 'fp-aaaa',
    boundaryIndex: 4,
    systemInstruction: { parts: [{ text: 'sys' }] },
    contents: makeContents(6),
    ...overrides,
  }
}

function makeConfig(overrides: Partial<ResolvedGeminiCacheConfig> = {}): ResolvedGeminiCacheConfig {
  return {
    ttlSec: 600,
    extendTtlOnHit: true,
    minPromptTokens: 4096,
    growthTokens: 4096,
    ...overrides,
  }
}

beforeEach(() => {
  localStorage.clear()
  resetGeminiContextCacheRuntime()
  resetGeminiCacheWiringRuntime()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('evaluateGeminiCacheBeforeRequest', () => {
  test.each([
    { input: { entry: undefined }, reason: 'no-state' },
    { input: { entry: makeEntry({ expiresAt: NOW }) }, reason: 'expired' },
    { input: { modelId: 'gemini-other' }, reason: 'model-mismatch' },
    { input: { credentialFp: 'fp-bbbb' }, reason: 'credential-mismatch' },
  ])('misses on $reason', ({ input, reason }) => {
    expect(evaluateGeminiCacheBeforeRequest(makePreInput(input))).toEqual({ action: 'miss', reason })
  })

  test.each([
    { input: { contents: makeContents(3) }, reason: 'boundary-out-of-range', countsTowardGuard: false },
    {
      input: { systemInstruction: { parts: [{ text: 'changed sys' }] } },
      reason: 'prefix-mismatch',
      countsTowardGuard: true,
    },
  ])('invalidates on $reason', ({ input, reason, countsTowardGuard }) => {
    expect(evaluateGeminiCacheBeforeRequest(makePreInput(input))).toEqual({
      action: 'invalidate',
      reason,
      staleCacheName: 'cachedContents/abc123',
      countsTowardGuard,
    })
  })

  test.each([
    { name: 'a valid prefix', input: {} },
    { name: 'an empty suffix', input: { contents: makeContents(4) } },
    { name: 'one millisecond before expiry', input: { entry: makeEntry({ expiresAt: NOW + 1 }) } },
  ])('applies the stored boundary for $name without mutating the request', ({ input }) => {
    const request = makePreInput(input)
    const before = structuredClone(request)
    expect(evaluateGeminiCacheBeforeRequest(request)).toEqual({
      action: 'apply',
      cacheName: 'cachedContents/abc123',
      boundaryIndex: 4,
    })
    expect(request).toEqual(before)
  })
})

describe('decideGeminiCacheAfterResponse', () => {
  const miss: GeminiCachePostResponseInput = {
    pre: { action: 'miss', reason: 'no-state' },
    entry: undefined,
    now: NOW,
    promptTokens: 10_000,
    boundaryIndex: 4,
    consecutiveInvalidations: 0,
    config: makeConfig(),
  }

  test('creates at the minimum token count until the invalidation limit is reached', () => {
    const decide = (consecutiveInvalidations: number) =>
      decideGeminiCacheAfterResponse({ ...miss, promptTokens: 4096, consecutiveInvalidations })
    expect(decide(GEMINI_CACHE_INVALIDATION_LIMIT - 1)).toEqual({ create: { boundaryIndex: 4 } })
    expect(decide(GEMINI_CACHE_INVALIDATION_LIMIT)).toEqual({ disableSession: true })
  })

  test('miss with surviving entry replaces its cacheName on create', () => {
    const decision = decideGeminiCacheAfterResponse({
      ...miss,
      pre: { action: 'miss', reason: 'credential-mismatch' },
      entry: makeEntry(),
      boundaryIndex: 5,
    })
    expect(decision.create).toEqual({ boundaryIndex: 5, replaceCacheName: 'cachedContents/abc123' })
  })
})

describe('deriveCachedContentsUrl', () => {
  test('converts generateContent and stream URLs', () => {
    expect(deriveCachedContentsUrl('https://demo.test/v1beta/models/gemini-demo:generateContent')).toBe(
      'https://demo.test/v1beta/cachedContents',
    )
    expect(deriveCachedContentsUrl('https://demo.test/v1beta/models/gemini-demo:streamGenerateContent?alt=sse')).toBe(
      'https://demo.test/v1beta/cachedContents',
    )
  })

  test('roots a global Vertex URL at the location, not the publisher', () => {
    const url =
      'https://aiplatform.googleapis.com/v1/projects/my-proj/locations/global' +
      '/publishers/google/models/gemini-3-flash-preview:generateContent'
    expect(deriveCachedContentsUrl(url)).toBe(
      'https://aiplatform.googleapis.com/v1/projects/my-proj/locations/global/cachedContents',
    )
  })
})

describe('deriveGeminiCacheModel', () => {
  test('Vertex shape returns the full resource path from the URL', () => {
    const url =
      'https://aiplatform.googleapis.com/v1/projects/my-proj/locations/global' +
      '/publishers/google/models/gemini-3-flash-preview:generateContent'
    expect(deriveGeminiCacheModel(url, 'gemini-3-flash-preview')).toBe(
      'projects/my-proj/locations/global/publishers/google/models/gemini-3-flash-preview',
    )
  })
})

describe('beginGeminiCacheTurn — stale-write race (generation guard)', () => {
  const CHAT_URL = 'https://demo.test/v1beta/models/gemini-demo:generateContent'
  const sys = { parts: [{ text: 'sys' }] }

  function makeCache(chatKey: string): AdapterCacheContext {
    return {
      promptCaching: { enabled: true, ttlSec: 600 },
      chatKey,
      task: 'model',
      presetId: 'preset-1',
      fetchImpl: fetch,
    }
  }
  function startTurn(chatKey: string, contents: unknown[], fetchImpl: typeof fetch) {
    return beginGeminiCacheTurn({
      cache: makeCache(chatKey),
      url: CHAT_URL,
      headers: { 'x-goog-api-key': 'secret' },
      body: { systemInstruction: sys, contents },
      modelId: 'gemini-demo',
      credentialKey: 'key1',
      boundaryIndex: 2,
      fetchImpl,
    })
  }

  test('a late TTL-extend from an earlier turn does not resurrect a cache a newer turn removed', async () => {
    const key = buildGeminiCacheKey('chat-race-1', 'model', 'preset-1')
    const contents1 = makeContents(4)
    setGeminiCacheEntry(key, {
      cacheName: 'cachedContents/A',
      modelId: 'gemini-demo',
      createdAt: Date.now() - 10_000,
      expiresAt: Date.now() + 100_000,
      boundaryIndex: 2,
      prefixHash: computeGeminiPrefixHash(sys, contents1, 2),
      promptTokensAtCreation: 10_000,
      credentialFp: computeGeminiCredentialFp('key1'),
    })
    let releaseExtend!: () => void
    const extendGate = new Promise<void>(r => {
      releaseExtend = r
    })
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'PATCH') await extendGate
      return new Response('{}', { status: 200 })
    }) as typeof fetch
    const turn1 = startTurn('chat-race-1', contents1, fetchImpl)
    expect(turn1?.appliedCache).toBe(true)
    turn1!.finish(10_000)
    await Promise.resolve()
    const contents2 = [{ role: 'user', parts: [{ text: 'CHANGED' }] }, ...contents1.slice(1)]
    const turn2 = startTurn('chat-race-1', contents2, fetchImpl)
    expect(turn2?.appliedCache).toBe(false)
    expect(getGeminiCacheEntry(key)).toBeUndefined()
    expect(getGeminiCacheInvalidationCount(key)).toBe(1)
    releaseExtend()
    await settleGeminiCacheTasks()
    expect(getGeminiCacheEntry(key)).toBeUndefined()
    expect(getGeminiCacheInvalidationCount(key)).toBe(1)
  })

  test('a late create from a superseded turn is discarded and its orphan deleted', async () => {
    const key = buildGeminiCacheKey('chat-race-2', 'model', 'preset-1')
    const contents1 = makeContents(4)
    let releaseCreate!: () => void
    const createGate = new Promise<void>(r => {
      releaseCreate = r
    })
    const seen: { method: string; url: string }[] = []
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      seen.push({ method, url: String(input) })
      if (method === 'POST') await createGate
      return new Response(JSON.stringify({ name: 'cachedContents/B' }), { status: 200 })
    }) as typeof fetch
    const turn1 = startTurn('chat-race-2', contents1, fetchImpl)
    expect(turn1?.appliedCache).toBe(false)
    turn1!.finish(10_000)
    await Promise.resolve()
    startTurn('chat-race-2', contents1, fetchImpl)
    releaseCreate()
    await settleGeminiCacheTasks()
    expect(getGeminiCacheEntry(key)).toBeUndefined()
    expect(seen.some(c => c.method === 'DELETE' && c.url.includes('B'))).toBe(true)
  })

  test('a late 403 from a superseded turn does not disable the newest session', async () => {
    const key = buildGeminiCacheKey('chat-race-3', 'model', 'preset-1')
    const contents1 = makeContents(4)
    let release403!: () => void
    const gate = new Promise<void>(r => {
      release403 = r
    })
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'POST') {
        await gate
        return new Response('{}', { status: 403 })
      }
      return new Response('{}', { status: 200 })
    }) as typeof fetch
    const turn1 = startTurn('chat-race-3', contents1, fetchImpl)
    turn1!.finish(10_000)
    await Promise.resolve()
    startTurn('chat-race-3', contents1, fetchImpl)
    release403()
    await settleGeminiCacheTasks()
    expect(isGeminiCacheSessionDisabled(key)).toBe(false)
  })
})
