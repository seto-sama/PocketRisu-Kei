// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import {
    GEMINI_CACHE_DEFAULTS,
    GEMINI_CACHE_INVALIDATION_LIMIT,
    applyGeminiCacheToBody,
    buildGeminiCacheCreateBody,
    buildGeminiCacheEntry,
    buildGeminiCacheKey,
    bumpGeminiCacheInvalidationCount,
    computeGeminiCredentialFp,
    computeGeminiPrefixHash,
    createGeminiCachedContentsClient,
    decideGeminiCacheAfterResponse,
    deriveCachedContentsUrl,
    deriveGeminiCacheModel,
    disableGeminiCacheSession,
    evaluateGeminiCacheBeforeRequest,
    getGeminiCacheEntry,
    getGeminiCacheInvalidationCount,
    isGeminiCacheSessionDisabled,
    removeGeminiCacheEntry,
    resetGeminiCacheInvalidationCount,
    resetGeminiContextCacheRuntime,
    resolveGeminiCacheConfig,
    setGeminiCacheEntry,
    type GeminiCachePostResponseInput,
    type GeminiCachePreRequestInput,
    type GeminiCacheStateEntry,
    type ResolvedGeminiCacheConfig,
} from './geminiContextCache'
import { beginGeminiCacheTurn, resetGeminiCacheWiringRuntime, settleGeminiCacheTasks } from './geminiCacheWiring'
import type { AdapterCacheContext } from '../adapter/types'

const STORAGE_KEY = 'pocketRisuGeminiCacheState'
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

describe('resolveGeminiCacheConfig', () => {
    test('disabled or missing config resolves to null', () => {
        expect(resolveGeminiCacheConfig(undefined)).toBeNull()
        expect(resolveGeminiCacheConfig(null)).toBeNull()
        expect(resolveGeminiCacheConfig({ enabled: false, ttlSec: 999 })).toBeNull()
    })

    test('enabled config fills defaults', () => {
        expect(resolveGeminiCacheConfig({ enabled: true })).toEqual({ ...GEMINI_CACHE_DEFAULTS })
    })

    test('overrides apply; non-positive values fall back to defaults', () => {
        expect(
            resolveGeminiCacheConfig({
                enabled: true,
                ttlSec: 1200,
                extendTtlOnHit: false,
                minPromptTokens: 0,
                growthTokens: -5,
            }),
        ).toEqual({
            ttlSec: 1200,
            extendTtlOnHit: false,
            minPromptTokens: GEMINI_CACHE_DEFAULTS.minPromptTokens,
            growthTokens: GEMINI_CACHE_DEFAULTS.growthTokens,
        })
    })
})

describe('hashing', () => {
    test('equivalent prefixes produce the same cache key', () => {
        const contents = makeContents(6)
        const a = computeGeminiPrefixHash({ parts: [{ text: 'sys' }] }, contents, 4)
        const b = computeGeminiPrefixHash({ parts: [{ text: 'sys' }] }, makeContents(6), 4)
        expect(a).toBe(b)
    })

    test('prefix hash ignores contents past the boundary', () => {
        const short = makeContents(4)
        const long = [...makeContents(4), { role: 'user', parts: [{ text: 'new turn' }] }]
        expect(computeGeminiPrefixHash(undefined, short, 4)).toBe(computeGeminiPrefixHash(undefined, long, 4))
    })

    test('prefix hash changes when systemInstruction or a prefix message changes', () => {
        const contents = makeContents(6)
        const base = computeGeminiPrefixHash({ parts: [{ text: 'sys' }] }, contents, 4)
        expect(computeGeminiPrefixHash({ parts: [{ text: 'SYS!' }] }, contents, 4)).not.toBe(base)
        const edited = makeContents(6)
        edited[1].parts[0].text = 'edited'
        expect(computeGeminiPrefixHash({ parts: [{ text: 'sys' }] }, edited, 4)).not.toBe(base)
    })

    test('credential fingerprint is stable and separates different keys', () => {
        const a = computeGeminiCredentialFp('key-one')
        const b = computeGeminiCredentialFp('key-two')
        expect(a).not.toBe(b)
        expect(computeGeminiCredentialFp('key-one')).toBe(a)
    })
})

describe('evaluateGeminiCacheBeforeRequest', () => {
    test('no cachePoint in the request bypasses caching entirely', () => {
        expect(evaluateGeminiCacheBeforeRequest(makePreInput({ boundaryIndex: null }))).toEqual({
            action: 'bypass',
            reason: 'no-cache-point',
        })
    })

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
    const hit: GeminiCachePostResponseInput = {
        ...miss,
        pre: { action: 'apply', cacheName: 'cachedContents/abc123', boundaryIndex: 4 },
        entry: makeEntry(),
        promptTokens: 11_000,
    }

    test.each([
        { remainingMs: 300_001, enabled: true, extendTtl: false },
        { remainingMs: 300_000, enabled: true, extendTtl: false },
        { remainingMs: 299_999, enabled: true, extendTtl: true },
        { remainingMs: 1000, enabled: false, extendTtl: false },
    ])(
        'checks half-TTL at $remainingMs ms remaining with extension enabled=$enabled',
        ({ remainingMs, enabled, extendTtl }) => {
            const decision = decideGeminiCacheAfterResponse({
                ...hit,
                entry: makeEntry({ expiresAt: NOW + remainingMs }),
                config: makeConfig({ extendTtlOnHit: enabled }),
            })
            expect(decision).toEqual({
                resetInvalidations: true,
                disableSession: false,
                extendTtl,
                create: null,
                reason: extendTtl ? 'hit-extend' : 'hit-fresh',
            })
        },
    )

    test('recreates at the growth threshold when the cache point advanced', () => {
        const decision = decideGeminiCacheAfterResponse({ ...hit, promptTokens: 14_096, boundaryIndex: 6 })
        expect(decision).toEqual({
            resetInvalidations: true,
            disableSession: false,
            extendTtl: false,
            create: { boundaryIndex: 6, replaceCacheName: 'cachedContents/abc123' },
            reason: 'hit-regrow',
        })
    })

    test.each([
        { promptTokens: 20_000, boundaryIndex: 4 },
        { promptTokens: 14_095, boundaryIndex: 6 },
    ])('keeps the cache at $promptTokens tokens and boundary $boundaryIndex', input => {
        expect(decideGeminiCacheAfterResponse({ ...hit, ...input })).toMatchObject({
            create: null,
            reason: 'hit-fresh',
        })
    })

    test.each([
        { promptTokens: undefined, reason: 'no-usage' },
        { promptTokens: 4095, reason: 'below-min-tokens' },
    ])('skips creation on $reason', ({ promptTokens, reason }) => {
        expect(decideGeminiCacheAfterResponse({ ...miss, promptTokens })).toMatchObject({ create: null, reason })
    })

    test('skips creation without a cache point', () => {
        const decision = decideGeminiCacheAfterResponse({
            ...miss,
            pre: { action: 'bypass', reason: 'no-cache-point' },
            boundaryIndex: null,
        })
        expect(decision).toMatchObject({ create: null, reason: 'no-cache-point' })
    })

    test('creates at the minimum token count until the invalidation limit is reached', () => {
        const decide = (consecutiveInvalidations: number) =>
            decideGeminiCacheAfterResponse({ ...miss, promptTokens: 4096, consecutiveInvalidations })

        expect(decide(GEMINI_CACHE_INVALIDATION_LIMIT - 1)).toMatchObject({
            disableSession: false,
            reason: 'create',
            create: { boundaryIndex: 4 },
        })
        expect(decide(GEMINI_CACHE_INVALIDATION_LIMIT)).toEqual({
            resetInvalidations: false,
            disableSession: true,
            extendTtl: false,
            create: null,
            reason: 'invalidation-guard',
        })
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

describe('body transforms', () => {
    test('applyGeminiCacheToBody sets cachedContent, slices the suffix, strips cached fields', () => {
        const contents = makeContents(6)
        const body: Record<string, unknown> = {
            contents,
            systemInstruction: { parts: [{ text: 'sys' }] },
            tools: [{ functionDeclarations: [] }],
            toolConfig: { mode: 'AUTO' },
            generationConfig: { temperature: 1 },
        }
        const next = applyGeminiCacheToBody(body, { cacheName: 'cachedContents/abc123', boundaryIndex: 4 })
        expect(next['cachedContent']).toBe('cachedContents/abc123')
        expect(next['contents']).toEqual(contents.slice(4))
        expect(next).not.toHaveProperty('systemInstruction')
        expect(next).not.toHaveProperty('tools')
        expect(next).not.toHaveProperty('toolConfig')
        expect(next['generationConfig']).toEqual({ temperature: 1 })
    })

    test('applyGeminiCacheToBody does not mutate the original body', () => {
        const body: Record<string, unknown> = {
            contents: makeContents(6),
            systemInstruction: { parts: [{ text: 'sys' }] },
        }
        const snapshot = JSON.parse(JSON.stringify(body))
        applyGeminiCacheToBody(body, { cacheName: 'cachedContents/abc123', boundaryIndex: 4 })
        expect(JSON.parse(JSON.stringify(body))).toEqual(snapshot)
    })

    test('boundary == contents length yields an empty suffix', () => {
        const next = applyGeminiCacheToBody(
            { contents: makeContents(4) },
            { cacheName: 'cachedContents/abc123', boundaryIndex: 4 },
        )
        expect(next['contents']).toEqual([])
    })

    test('buildGeminiCacheCreateBody shapes the creation payload', () => {
        const contents = makeContents(6)
        const body = buildGeminiCacheCreateBody({
            model: 'models/gemini-demo',
            ttlSec: 600,
            systemInstruction: { parts: [{ text: 'sys' }] },
            contents,
            boundaryIndex: 4,
        })
        expect(body).toEqual({
            model: 'models/gemini-demo',
            ttl: '600s',
            systemInstruction: { parts: [{ text: 'sys' }] },
            contents: contents.slice(0, 4),
        })
        expect(contents).toHaveLength(6)
    })

    test('buildGeminiCacheCreateBody passes a Vertex resource-name model through verbatim', () => {
        const body = buildGeminiCacheCreateBody({
            model: 'projects/my-proj/locations/global/publishers/google/models/gemini-3-flash-preview',
            ttlSec: 600,
            contents: makeContents(4),
            boundaryIndex: 4,
        })
        expect(body['model']).toBe('projects/my-proj/locations/global/publishers/google/models/gemini-3-flash-preview')
    })

    test('buildGeminiCacheCreateBody omits systemInstruction when absent', () => {
        const body = buildGeminiCacheCreateBody({
            model: 'models/gemini-demo',
            ttlSec: 600,
            contents: makeContents(4),
            boundaryIndex: 4,
        })
        expect(body).not.toHaveProperty('systemInstruction')
    })
})

describe('deriveCachedContentsUrl', () => {
    test('converts generateContent and stream URLs', () => {
        expect(deriveCachedContentsUrl('https://demo.test/v1beta/models/gemini-demo:generateContent')).toBe(
            'https://demo.test/v1beta/cachedContents',
        )
        expect(
            deriveCachedContentsUrl('https://demo.test/v1beta/models/gemini-demo:streamGenerateContent?alt=sse'),
        ).toBe('https://demo.test/v1beta/cachedContents')
    })

    test('converts the bare models base', () => {
        expect(deriveCachedContentsUrl('https://demo.test/v1beta/models')).toBe(
            'https://demo.test/v1beta/cachedContents',
        )
    })

    test('returns null for unrecognized shapes', () => {
        expect(deriveCachedContentsUrl('https://demo.test/v1/chat/completions')).toBeNull()
    })

    test('roots a global Vertex URL at the location, not the publisher', () => {
        const url =
            'https://aiplatform.googleapis.com/v1/projects/my-proj/locations/global' +
            '/publishers/google/models/gemini-3-flash-preview:generateContent'
        expect(deriveCachedContentsUrl(url)).toBe(
            'https://aiplatform.googleapis.com/v1/projects/my-proj/locations/global/cachedContents',
        )
    })

    test('handles a regional Vertex host and the stream suffix', () => {
        const url =
            'https://us-central1-aiplatform.googleapis.com/v1/projects/p/locations/us-central1' +
            '/publishers/google/models/gemini-3.1-pro-preview:streamGenerateContent?alt=sse'
        expect(deriveCachedContentsUrl(url)).toBe(
            'https://us-central1-aiplatform.googleapis.com/v1/projects/p/locations/us-central1/cachedContents',
        )
    })

    test('converts the bare Vertex publisher base', () => {
        const url = 'https://aiplatform.googleapis.com/v1/projects/p/locations/global/publishers/google/models'
        expect(deriveCachedContentsUrl(url)).toBe(
            'https://aiplatform.googleapis.com/v1/projects/p/locations/global/cachedContents',
        )
    })
})

describe('deriveGeminiCacheModel', () => {
    test('Studio shape returns models/{id}', () => {
        expect(
            deriveGeminiCacheModel('https://demo.test/v1beta/models/gemini-demo:generateContent', 'gemini-demo'),
        ).toBe('models/gemini-demo')
        expect(deriveGeminiCacheModel('https://demo.test/v1beta/models', 'gemini-demo')).toBe('models/gemini-demo')
    })

    test('Vertex shape returns the full resource path from the URL', () => {
        const url =
            'https://aiplatform.googleapis.com/v1/projects/my-proj/locations/global' +
            '/publishers/google/models/gemini-3-flash-preview:generateContent'
        expect(deriveGeminiCacheModel(url, 'gemini-3-flash-preview')).toBe(
            'projects/my-proj/locations/global/publishers/google/models/gemini-3-flash-preview',
        )
    })

    test('Vertex stream suffix and regional host still yield the resource path', () => {
        const url =
            'https://us-central1-aiplatform.googleapis.com/v1/projects/p/locations/us-central1' +
            '/publishers/google/models/gemini-3.1-pro-preview:streamGenerateContent?alt=sse'
        expect(deriveGeminiCacheModel(url, 'gemini-3.1-pro-preview')).toBe(
            'projects/p/locations/us-central1/publishers/google/models/gemini-3.1-pro-preview',
        )
    })

    test('falls back to models/{id} when the Vertex path lacks a /projects/ segment', () => {
        const url = 'https://aiplatform.googleapis.com/publishers/google/models/gemini-demo:generateContent'
        expect(deriveGeminiCacheModel(url, 'gemini-demo')).toBe('models/gemini-demo')
    })

    test('Vertex resource path is version-agnostic (v1beta1 still parses)', () => {
        const url =
            'https://aiplatform.googleapis.com/v1beta1/projects/my-proj/locations/global' +
            '/publishers/google/models/gemini-3-flash-preview:generateContent'
        expect(deriveGeminiCacheModel(url, 'gemini-3-flash-preview')).toBe(
            'projects/my-proj/locations/global/publishers/google/models/gemini-3-flash-preview',
        )
    })
})

describe('state store', () => {
    test('set/get roundtrip mirrors to localStorage', () => {
        const key = buildGeminiCacheKey('chat-1', 'model', 'preset-1')
        const entry = makeEntry()
        setGeminiCacheEntry(key, entry)
        expect(getGeminiCacheEntry(key, NOW)).toEqual(entry)
        const mirrored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
        expect(mirrored[key]).toEqual(entry)
    })

    test('remove deletes the entry and the mirror copy', () => {
        const key = buildGeminiCacheKey('chat-1', 'model', 'preset-1')
        setGeminiCacheEntry(key, makeEntry())
        removeGeminiCacheEntry(key)
        expect(getGeminiCacheEntry(key, NOW)).toBeUndefined()
        expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')).toEqual({})
    })

    test('expired entry is pruned on read', () => {
        const key = buildGeminiCacheKey('chat-1', 'model', 'preset-1')
        setGeminiCacheEntry(key, makeEntry({ expiresAt: NOW }))
        expect(getGeminiCacheEntry(key, NOW)).toBeUndefined()
        expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')).toEqual({})
    })

    test('mirror load skips expired and malformed entries', () => {
        const live = makeEntry({ expiresAt: Date.now() + 600_000 })
        localStorage.setItem(
            STORAGE_KEY,
            JSON.stringify({
                'chat-live::model::p1': live,
                'chat-expired::model::p1': makeEntry({ expiresAt: 1 }),
                'chat-bad::model::p1': { cacheName: 42 },
            }),
        )
        resetGeminiContextCacheRuntime()
        expect(getGeminiCacheEntry('chat-live::model::p1')).toEqual(live)
        expect(getGeminiCacheEntry('chat-expired::model::p1')).toBeUndefined()
        expect(getGeminiCacheEntry('chat-bad::model::p1')).toBeUndefined()
    })

    test('corrupt mirror JSON is ignored without throwing', () => {
        localStorage.setItem(STORAGE_KEY, 'not json{{')
        resetGeminiContextCacheRuntime()
        expect(getGeminiCacheEntry('any::model::p1')).toBeUndefined()
    })

    test('localStorage write failure is harmless', () => {
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('quota exceeded')
        })
        const key = buildGeminiCacheKey('chat-1', 'model', 'preset-1')
        const entry = makeEntry()
        expect(() => setGeminiCacheEntry(key, entry)).not.toThrow()
        expect(getGeminiCacheEntry(key, NOW)).toEqual(entry)
    })

    test('buildGeminiCacheEntry prefers server expireTime over local ttl', () => {
        const base = {
            cacheName: 'cachedContents/new',
            modelId: 'gemini-demo',
            now: NOW,
            ttlSec: 600,
            boundaryIndex: 4,
            prefixHash: 'deadbeef',
            promptTokensAtCreation: 9000,
            credentialFp: 'fp-aaaa',
        }
        expect(buildGeminiCacheEntry(base).expiresAt).toBe(NOW + 600_000)
        expect(buildGeminiCacheEntry({ ...base, expireTimeMs: NOW + 123_000 }).expiresAt).toBe(NOW + 123_000)
    })
})

describe('session guards', () => {
    test('invalidation count bumps, reads, and resets', () => {
        const key = 'chat-1::model::p1'
        expect(getGeminiCacheInvalidationCount(key)).toBe(0)
        expect(bumpGeminiCacheInvalidationCount(key)).toBe(1)
        expect(bumpGeminiCacheInvalidationCount(key)).toBe(2)
        expect(getGeminiCacheInvalidationCount(key)).toBe(2)
        resetGeminiCacheInvalidationCount(key)
        expect(getGeminiCacheInvalidationCount(key)).toBe(0)
    })

    test('invalidation count is in-memory only: a reload starts the guard at zero', () => {
        const key = 'chat-1::model::p1'
        bumpGeminiCacheInvalidationCount(key)
        bumpGeminiCacheInvalidationCount(key)
        expect(getGeminiCacheInvalidationCount(key)).toBe(2)
        resetGeminiContextCacheRuntime()
        expect(getGeminiCacheInvalidationCount(key)).toBe(0)
    })

    test('disableGeminiCacheSession warns once per key', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const key = 'chat-1::model::p1'
        expect(isGeminiCacheSessionDisabled(key)).toBe(false)
        disableGeminiCacheSession(key)
        disableGeminiCacheSession(key)
        expect(isGeminiCacheSessionDisabled(key)).toBe(true)
        expect(warn).toHaveBeenCalledTimes(1)
    })
})

describe('cachedContents REST client', () => {
    interface CapturedCall {
        url: string
        method: string
        headers: Record<string, string>
        body: Record<string, unknown> | undefined
    }

    function captureFetch(response: Response | (() => Response)): {
        fetchImpl: typeof fetch
        calls: CapturedCall[]
    } {
        const calls: CapturedCall[] = []
        const fetchImpl: typeof fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
            calls.push({
                url,
                method: (init?.method ?? 'GET') as string,
                headers: (init?.headers ?? {}) as Record<string, string>,
                body: init?.body != null ? JSON.parse(init.body as string) : undefined,
            })
            return typeof response === 'function' ? response() : response
        }
        return { fetchImpl, calls }
    }

    function jsonResponse(body: unknown, status = 200): Response {
        return new Response(JSON.stringify(body), { status })
    }

    const clientOpts = {
        cachedContentsUrl: 'https://demo.test/v1beta/cachedContents',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': 'secret' },
    }

    test('create POSTs the body with injected headers and parses name/expireTime', async () => {
        const { fetchImpl, calls } = captureFetch(
            jsonResponse({
                name: 'cachedContents/new1',
                expireTime: new Date(NOW + 600_000).toISOString(),
            }),
        )
        const client = createGeminiCachedContentsClient({ ...clientOpts, fetchImpl })
        const result = await client.create({ model: 'models/gemini-demo', ttl: '600s', contents: [] })
        expect(result).toEqual({
            ok: true,
            status: 200,
            name: 'cachedContents/new1',
            expireTimeMs: NOW + 600_000,
        })
        expect(calls).toHaveLength(1)
        expect(calls[0].url).toBe('https://demo.test/v1beta/cachedContents')
        expect(calls[0].method).toBe('POST')
        expect(calls[0].headers['x-goog-api-key']).toBe('secret')
        expect(calls[0].body).toEqual({ model: 'models/gemini-demo', ttl: '600s', contents: [] })
    })

    test('create without expireTime omits expireTimeMs', async () => {
        const { fetchImpl } = captureFetch(jsonResponse({ name: 'cachedContents/new1' }))
        const client = createGeminiCachedContentsClient({ ...clientOpts, fetchImpl })
        const result = await client.create({})
        expect(result.ok).toBe(true)
        expect(result.expireTimeMs).toBeUndefined()
    })

    test('create surfaces HTTP failure as ok:false with status', async () => {
        const { fetchImpl } = captureFetch(jsonResponse({ error: { message: 'too small' } }, 400))
        const client = createGeminiCachedContentsClient({ ...clientOpts, fetchImpl })
        expect(await client.create({})).toEqual({ ok: false, status: 400 })
    })

    test('create never throws on network failure', async () => {
        const fetchImpl: typeof fetch = async () => {
            throw new Error('network down')
        }
        const client = createGeminiCachedContentsClient({ ...clientOpts, fetchImpl })
        expect(await client.create({})).toEqual({ ok: false })
    })

    test('create with a malformed response body is ok:false', async () => {
        const { fetchImpl } = captureFetch(jsonResponse({ unexpected: true }))
        const client = createGeminiCachedContentsClient({ ...clientOpts, fetchImpl })
        expect(await client.create({})).toEqual({ ok: false, status: 200 })
    })

    test.each([
        { base: clientOpts.cachedContentsUrl, suffix: '/abc123' },
        {
            base: 'https://aiplatform.googleapis.com/v1/projects/p/locations/global/cachedContents',
            suffix: '/abc123?updateMask=ttl',
        },
        {
            base: 'https://vertex.internal.example/v1/projects/p/locations/global/cachedContents',
            suffix: '/abc123?updateMask=ttl',
        },
    ])('PATCHes the TTL using the update mask required by $base', async ({ base, suffix }) => {
        const { fetchImpl, calls } = captureFetch(jsonResponse({}))
        const client = createGeminiCachedContentsClient({ ...clientOpts, cachedContentsUrl: base, fetchImpl })
        expect(await client.extend('cachedContents/abc123', 900)).toEqual({ ok: true, status: 200 })
        expect(calls[0]).toMatchObject({ url: base + suffix, method: 'PATCH', body: { ttl: '900s' } })
    })

    test('remove DELETEs the resource URL without a body', async () => {
        const { fetchImpl, calls } = captureFetch(jsonResponse({}))
        const client = createGeminiCachedContentsClient({ ...clientOpts, fetchImpl })
        const result = await client.remove('cachedContents/abc123')
        expect(result).toEqual({ ok: true, status: 200 })
        expect(calls[0].url).toBe('https://demo.test/v1beta/cachedContents/abc123')
        expect(calls[0].method).toBe('DELETE')
        expect(calls[0].body).toBeUndefined()
    })

    test('extend/remove surface 404 status for expired-cache classification', async () => {
        const { fetchImpl } = captureFetch(jsonResponse({ error: {} }, 404))
        const client = createGeminiCachedContentsClient({ ...clientOpts, fetchImpl })
        expect(await client.extend('cachedContents/gone', 600)).toEqual({ ok: false, status: 404 })
        expect(await client.remove('cachedContents/gone')).toEqual({ ok: false, status: 404 })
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
