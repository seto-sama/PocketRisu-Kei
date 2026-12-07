import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { get } from 'svelte/store'
import {
    addBadge,
    appendText,
    computeTokPerSec,
    clearStatus,
    endStatus,
    isTerminalPhase,
    markPhase,
    observeText,
    recomputeEntry,
    requestStatusIdForJob,
    requestStatuses,
    refreshRequestStatusTokenCounts,
    settleRequestStatusTokenization,
    setStatusTokenCounter,
    startStatus,
    stopStatusTimer,
    trimSamples,
    type RequestStatusEntry,
    STALL_THRESHOLD_MS,
    STATUS_TICK_MS,
    STATUS_ABANDON_MS,
} from './requestStatus'
import { activateRequestStatus, hasRequestStatusAction } from './requestStatusActions'

beforeEach(() => {
    requestStatuses.set(new Map())
    setStatusTokenCounter(null)
})
afterEach(async () => {
    await settleRequestStatusTokenization()
    for (const id of get(requestStatuses).keys()) clearStatus(id)
    stopStatusTimer()
    setStatusTokenCounter(null)
    vi.restoreAllMocks()
    vi.useRealTimers()
})

function makeEntry(over: Partial<RequestStatusEntry> = {}): RequestStatusEntry {
    return {
        id: 'g1',
        kind: 'main',
        label: 'preset',
        phase: 'responding',
        thinkingTokens: 0,
        responseTokens: 0,
        tokPerSec: 0,
        startedAt: 0,
        lastChunkAt: 0,
        badges: [],
        thinkingText: '',
        responseText: '',
        textDirty: false,
        tokenSamples: [],
        ...over,
    }
}

describe('computeTokPerSec', () => {
    it.each([
        { name: 'no samples', samples: [], now: 1000, expected: 0 },
        { name: 'one sample', samples: [{ at: 1000, tokens: 5 }], now: 1000, expected: 0 },
        {
            name: 'growing counts', now: 2000, expected: 50,
            samples: [{ at: 0, tokens: 0 }, { at: 2000, tokens: 100 }],
        },
        {
            name: 'old samples', now: 5000, expected: 50,
            samples: [{ at: 0, tokens: 0 }, { at: 3000, tokens: 30 }, { at: 5000, tokens: 130 }],
        },
        {
            name: 'unchanged counts', now: 1000, expected: 0,
            samples: [{ at: 0, tokens: 50 }, { at: 1000, tokens: 50 }],
        },
    ])('handles $name', ({ samples, now, expected }) => {
        expect(computeTokPerSec(samples, now)).toBe(expected)
    })
})

describe('trimSamples', () => {
    it.each([
        {
            name: 'within the window', now: 5000,
            samples: [{ at: 0, tokens: 0 }, { at: 4000, tokens: 40 }], expected: [{ at: 4000, tokens: 40 }],
        },
        {
            name: 'after the window empties', now: 10000,
            samples: [{ at: 0, tokens: 0 }, { at: 100, tokens: 10 }], expected: [{ at: 100, tokens: 10 }],
        },
    ])('keeps the latest sample $name', ({ samples, now, expected }) => {
        expect(trimSamples(samples, now, 3000)).toEqual(expected)
    })
})

describe('recomputeEntry', () => {
    it('does not mutate the input entry', () => {
        const e = makeEntry({ tokenSamples: [{ at: 0, tokens: 0 }, { at: 1000, tokens: 50 }] })
        const snapshot = structuredClone(e)
        recomputeEntry(e, 1000)
        expect(e).toEqual(snapshot)
    })

    it.each([
        ['responding', 'stalled'],
        ['connecting', 'connecting'],
    ] as const)('recomputes quiet %s as %s', (phase, expected) => {
        const e = makeEntry({ phase, lastChunkAt: 0 })
        expect(recomputeEntry(e, STALL_THRESHOLD_MS + 1).phase).toBe(expected)
    })

    it('leaves terminal entries frozen', () => {
        const e = makeEntry({ phase: 'done', lastChunkAt: 0, tokPerSec: 42 })
        const re = recomputeEntry(e, STALL_THRESHOLD_MS + 9999)
        expect(re).toBe(e)
    })
})

describe('isTerminalPhase', () => {
    it('classifies terminal vs live', () => {
        expect(isTerminalPhase('done')).toBe(true)
        expect(isTerminalPhase('failed')).toBe(true)
        expect(isTerminalPhase('aborted')).toBe(true)
        expect(isTerminalPhase('connecting')).toBe(false)
        expect(isTerminalPhase('stalled')).toBe(false)
    })
})

describe('publish API', () => {
    it('uses the shared request id for recovered main and auxiliary jobs', () => {
        expect(requestStatusIdForJob({
            jobId: 'server-job',
            chatId: 'aux-request',
        })).toBe('aux-request')
        expect(requestStatusIdForJob({ jobId: 'legacy-job' })).toBe('legacy-job')
    })

    it('startStatus creates an entry', () => {
        const onActivate = vi.fn()
        startStatus('g1', { kind: 'main', label: 'gpt', chatId: 'c1', now: 100, onActivate })
        const e = get(requestStatuses).get('g1')!
        expect(e).toMatchObject({ phase: 'connecting', label: 'gpt', chatId: 'c1', startedAt: 100 })
        expect(hasRequestStatusAction('g1')).toBe(true)
        expect(activateRequestStatus('g1')).toBe(true)
        expect(onActivate).toHaveBeenCalledOnce()

        clearStatus('g1')
        expect(hasRequestStatusAction('g1')).toBe(false)
        expect(activateRequestStatus('g1')).toBe(false)
    })

    it.each([false, true])('honors cancellation (aborted before start: %s)', alreadyAborted => {
        const controller = new AbortController()
        if (alreadyAborted) controller.abort()
        startStatus('g1', {
            kind: 'main', label: 'gpt', now: 100,
            abortSignal: controller.signal,
        })
        if (!alreadyAborted) controller.abort()
        const entry = get(requestStatuses).get('g1')!
        expect(entry.phase).toBe('aborted')
        expect(entry.endedAt).toBeTypeOf('number')
    })

    it('markPhase increments retryAttempt only on retrying', () => {
        startStatus('g1', { kind: 'main', label: 'x', now: 0 })
        markPhase('g1', 'thinking', 10)
        expect(get(requestStatuses).get('g1')!.retryAttempt).toBeUndefined()
        markPhase('g1', 'retrying', 20)
        markPhase('g1', 'retrying', 30)
        expect(get(requestStatuses).get('g1')!.retryAttempt).toBe(2)
    })

    it('accumulates reasoning and responses across phase changes and stalls', () => {
        startStatus('g1', { kind: 'main', label: 'x', now: 0 })
        appendText('g1', { thinking: 'ab' }, 10)
        expect(get(requestStatuses).get('g1')?.phase).toBe('thinking')
        appendText('g1', { response: 'cd' }, 20)
        expect(get(requestStatuses).get('g1')?.phase).toBe('responding')
        markPhase('g1', 'stalled', 30)
        appendText('g1', { response: 'ef' }, 40)
        expect(get(requestStatuses).get('g1')).toMatchObject({
            phase: 'responding', thinkingText: 'ab', responseText: 'cdef', textDirty: true,
        })
    })

    it('observes replayed projections without duplicating reasoning or response prefixes', () => {
        startStatus('g1', { kind: 'main', label: 'x', now: 0 })
        observeText('g1', { thinking: 'thought' }, 10)
        expect(get(requestStatuses).get('g1')!.phase).toBe('thinking')
        observeText('g1', { thinking: 'thought', response: 'first' }, 20)
        observeText('g1', { thinking: 'thought', response: 'first chunk' }, 30)

        const entry = get(requestStatuses).get('g1')!
        expect(entry.phase).toBe('responding')
        expect(entry.thinkingText).toBe('thought')
        expect(entry.responseText).toBe('first chunk')
        expect(entry.lastChunkAt).toBe(30)
    })

    it('addBadge replaces a badge with the same key', () => {
        startStatus('g1', { kind: 'main', label: 'x', now: 0 })
        addBadge('g1', { key: 'cache', text: 'hit 1k' })
        addBadge('g1', { key: 'cache', text: 'hit 12k' })
        const e = get(requestStatuses).get('g1')!
        expect(e.badges).toHaveLength(1)
        expect(e.badges[0].text).toBe('hit 12k')
    })

    it('endStatus preserves provider usage over local token counts', async () => {
        startStatus('g1', { kind: 'main', label: 'x', now: 0 })
        appendText('g1', { response: 'hi' }, 10)
        endStatus('g1', 'done', { now: 100, usage: { responseTokens: 999, thinkingTokens: 3 } })
        await settleRequestStatusTokenization()
        const e = get(requestStatuses).get('g1')!
        expect(e).toMatchObject({ phase: 'done', responseTokens: 999, thinkingTokens: 3 })
    })

    it.each(['done', 'aborted'] as const)('keeps %s unchanged by late text and phase updates', outcome => {
        startStatus('g1', { kind: 'main', label: 'x', now: 0 })
        endStatus('g1', outcome, { now: 10 })
        appendText('g1', { response: 'late' }, 20)
        markPhase('g1', 'responding', 20)
        markPhase('g1', 'retrying', 30)
        expect(get(requestStatuses).get('g1')).toMatchObject({ phase: outcome, responseText: '' })
    })

    it.each([false, true])('reopens failed attempts and restores cancellation (already aborted: %s)', alreadyAborted => {
        vi.useFakeTimers()
        const controller = new AbortController()
        startStatus('g1', { kind: 'main', label: 'x', now: Date.now(), abortSignal: controller.signal })
        endStatus('g1', 'failed', { now: Date.now(), error: 'Synthetic failure' })
        vi.advanceTimersByTime(STATUS_TICK_MS)

        markPhase('g1', 'responding', Date.now())
        expect(get(requestStatuses).get('g1')?.phase).toBe('failed')
        if (alreadyAborted) controller.abort()
        markPhase('g1', 'retrying', Date.now(), controller.signal)
        expect(get(requestStatuses).get('g1')).toMatchObject({
            phase: alreadyAborted ? 'aborted' : 'retrying', retryAttempt: 1,
        })
        expect(get(requestStatuses).get('g1')?.error).toBeUndefined()
        if (!alreadyAborted) expect(get(requestStatuses).get('g1')?.endedAt).toBeUndefined()
        controller.abort()
        expect(get(requestStatuses).get('g1')?.phase).toBe('aborted')
    })

    it('helpers are no-ops on an unknown id (no throw)', () => {
        expect(() => markPhase('nope', 'thinking', 0)).not.toThrow()
        expect(() => appendText('nope', { response: 'x' }, 0)).not.toThrow()
        expect(() => addBadge('nope', { key: 'k', text: 't' })).not.toThrow()
        expect(() => endStatus('nope', 'failed', { now: 0 })).not.toThrow()
        expect(get(requestStatuses).size).toBe(0)
    })
})

describe('tick-time tokenization', () => {
    it.each([
        {
            name: 'injected tokenizer', counter: async (text: string) => Math.ceil(text.length / 2),
            thinkingTokens: 2, responseTokens: 3,
        },
        { name: 'character estimate', counter: null, thinkingTokens: 1, responseTokens: 2 },
    ])('recounts accumulated text with the $name', async ({ counter, thinkingTokens, responseTokens }) => {
        const t0 = Date.now()
        setStatusTokenCounter(counter)
        startStatus('g1', { kind: 'main', label: 'x', now: t0 })
        appendText('g1', { thinking: 'aaaa', response: 'bbbbbb' }, t0)
        await refreshRequestStatusTokenCounts()
        expect(get(requestStatuses).get('g1')).toMatchObject({ thinkingTokens, responseTokens, textDirty: false })
    })

    it('endStatus does a final recount when no usage is provided', async () => {
        setStatusTokenCounter(async (text) => text.length)
        startStatus('g1', { kind: 'main', label: 'x', now: 0 })
        appendText('g1', { response: 'hello' }, 10)
        endStatus('g1', 'done', { now: 20 })
        await settleRequestStatusTokenization()
        expect(get(requestStatuses).get('g1')!.responseTokens).toBe(5)
    })

    it('enriches an already-terminal server status with later provider usage', async () => {
        let release!: () => void
        const gate = new Promise<void>(resolve => { release = resolve })
        setStatusTokenCounter(async text => { await gate; return text.length })
        startStatus('g1', { kind: 'main', label: 'x', now: 0 })
        appendText('g1', { response: 'hello' }, 10)

        endStatus('g1', 'done', { now: 20 })
        endStatus('g1', 'done', { now: 30, usage: { responseTokens: 42 } })
        release()
        await settleRequestStatusTokenization()

        const entry = get(requestStatuses).get('g1')!
        expect(entry.phase).toBe('done')
        expect(entry.endedAt).toBe(20)
        expect(entry.responseTokens).toBe(42)
    })

    it('final recount does not clobber a restarted request (retry reuses id)', async () => {
        let release!: () => void
        const gate = new Promise<void>((r) => { release = r })
        setStatusTokenCounter(async (text) => { await gate; return text.length })
        startStatus('g1', { kind: 'main', label: 'x', now: 0 })
        appendText('g1', { response: 'aaaaa' }, 10)
        endStatus('g1', 'done', { now: 20 })
        startStatus('g1', { kind: 'main', label: 'x', now: 30 })
        appendText('g1', { response: 'bb' }, 40)
        release()
        await settleRequestStatusTokenization()
        const e = get(requestStatuses).get('g1')!
        expect(e.phase).toBe('responding')
        expect(e.responseText).toBe('bb')
        expect(e.responseTokens).not.toBe(5)
    })
})

describe('render timer', () => {
    it('keeps completed status stable and restarts ticking for new requests and retries', () => {
        vi.useFakeTimers()

        const firstStartedAt = Date.now()
        startStatus('g1', { kind: 'main', label: 'x', now: firstStartedAt })
        endStatus('g1', 'done', { now: firstStartedAt + 10 })
        vi.advanceTimersByTime(STATUS_TICK_MS * 2)

        const secondStartedAt = Date.now()
        startStatus('g2', { kind: 'main', label: 'x', now: secondStartedAt })
        markPhase('g2', 'responding', secondStartedAt)
        vi.advanceTimersByTime(STALL_THRESHOLD_MS + STATUS_TICK_MS)
        expect(get(requestStatuses).get('g2')?.phase).toBe('stalled')
        endStatus('g2', 'failed', { now: Date.now() })
        vi.advanceTimersByTime(STATUS_TICK_MS)

        markPhase('g2', 'retrying', Date.now())
        appendText('g2', { response: 'Synthetic response' }, Date.now())
        vi.advanceTimersByTime(STALL_THRESHOLD_MS + STATUS_TICK_MS)
        expect(get(requestStatuses).get('g2')?.phase).toBe('stalled')
        expect(get(requestStatuses).get('g1')?.phase).toBe('done')
    })

    it('drops a never-ending (hung) non-terminal entry past the abandon cap, so the timer stops', () => {
        vi.useFakeTimers()
        const start = Date.now()
        startStatus('g1', { kind: 'main', label: 'x', now: start })
        markPhase('g1', 'responding', start)
        vi.advanceTimersByTime(STATUS_ABANDON_MS + 1000)
        expect(get(requestStatuses).has('g1')).toBe(false)
    })
})
