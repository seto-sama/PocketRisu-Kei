import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
    addBadge,
    appendText,
    computeTokPerSec,
    clearStatus,
    endStatus,
    markPhase,
    observeText,
    requestStatusIdForJob,
    requestStatuses,
    refreshRequestStatusTokenCounts,
    settleRequestStatusTokenization,
    setStatusTokenCounter,
    startStatus,
    stopStatusTimer,
    trimSamples,
    STALL_THRESHOLD_MS,
    STATUS_TICK_MS,
    STATUS_ABANDON_MS,
} from './requestStatus'
import { activateRequestStatus, getRequestCancellation, hasRequestStatusAction } from './requestStatusActions'

beforeEach(() => {
    vi.useFakeTimers()
})

afterEach(async () => {
    await settleRequestStatusTokenization()
    for (const id of requestStatuses.keys()) clearStatus(id)
    stopStatusTimer()
    setStatusTokenCounter(null)
    vi.restoreAllMocks()
    vi.useRealTimers()
})

describe('computeTokPerSec', () => {
    it.each([
        { name: 'no samples', samples: [], now: 1000, expected: 0 },
        { name: 'one sample', samples: [{ at: 1000, tokens: 5 }], now: 1000, expected: 0 },
        {
            name: 'growing counts',
            now: 2000,
            expected: 50,
            samples: [
                { at: 0, tokens: 0 },
                { at: 2000, tokens: 100 },
            ],
        },
        {
            name: 'old samples',
            now: 5000,
            expected: 50,
            samples: [
                { at: 0, tokens: 0 },
                { at: 3000, tokens: 30 },
                { at: 5000, tokens: 130 },
            ],
        },
        {
            name: 'unchanged counts',
            now: 1000,
            expected: 0,
            samples: [
                { at: 0, tokens: 50 },
                { at: 1000, tokens: 50 },
            ],
        },
    ])('handles $name', ({ samples, now, expected }) => {
        expect(computeTokPerSec(samples, now)).toBe(expected)
    })
})

describe('trimSamples', () => {
    it.each([
        {
            name: 'within the window',
            now: 5000,
            samples: [
                { at: 0, tokens: 0 },
                { at: 4000, tokens: 40 },
            ],
            expected: [{ at: 4000, tokens: 40 }],
        },
        {
            name: 'after the window empties',
            now: 10000,
            samples: [
                { at: 0, tokens: 0 },
                { at: 100, tokens: 10 },
            ],
            expected: [{ at: 100, tokens: 10 }],
        },
    ])('keeps the latest sample $name', ({ samples, now, expected }) => {
        expect(trimSamples(samples, now, 3000)).toEqual(expected)
    })
})

describe('request lifecycle', () => {
    it('uses the shared request id for recovered main and auxiliary jobs', () => {
        expect(
            requestStatusIdForJob({
                jobId: 'server-job',
                chatId: 'aux-request',
            }),
        ).toBe('aux-request')
        expect(requestStatusIdForJob({ jobId: 'legacy-job' })).toBe('legacy-job')
    })

    it('registers a request and releases its action when cleared', () => {
        const onActivate = vi.fn()
        startStatus('g1', { kind: 'main', label: 'gpt', chatId: 'c1', now: 100, onActivate, onCancel: vi.fn() })
        const e = requestStatuses.get('g1')!
        expect(e).toMatchObject({ phase: 'connecting', label: 'gpt', chatId: 'c1', startedAt: 100 })
        expect(hasRequestStatusAction('g1')).toBe(true)
        expect(activateRequestStatus('g1')).toBe(true)
        expect(onActivate).toHaveBeenCalledOnce()

        clearStatus('g1')
        expect(hasRequestStatusAction('g1')).toBe(false)
        expect(activateRequestStatus('g1')).toBe(false)
        expect(getRequestCancellation('g1')).toBeUndefined()
    })

    it('keeps a request live when server cancellation fails so the user can try again', async () => {
        const controller = new AbortController()
        const onServerCancel = vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce(undefined)
        startStatus('g1', {
            kind: 'main',
            label: 'Synthetic',
            now: 100,
            onServerCancel,
            abortSignal: controller.signal,
            onCancel: () => controller.abort(),
        })

        await expect(getRequestCancellation('g1')!()).rejects.toThrow('Offline')
        expect(controller.signal.aborted).toBe(false)
        await getRequestCancellation('g1')!()
        expect(requestStatuses.get('g1')?.phase).toBe('aborted')
    })

    it.each([false, true])('honors cancellation (aborted before start: %s)', alreadyAborted => {
        const controller = new AbortController()
        if (alreadyAborted) controller.abort()
        startStatus('g1', {
            kind: 'main',
            label: 'gpt',
            now: 100,
            abortSignal: controller.signal,
        })
        if (!alreadyAborted) controller.abort()
        const entry = requestStatuses.get('g1')!
        expect(entry.phase).toBe('aborted')
        expect(entry.endedAt).toBeTypeOf('number')
    })

    it('counts retries without counting normal phase changes', () => {
        startStatus('g1', { kind: 'main', label: 'x', now: 0 })
        markPhase('g1', 'thinking', 10)
        expect(requestStatuses.get('g1')!.retryAttempt).toBeUndefined()
        markPhase('g1', 'retrying', 20)
        markPhase('g1', 'retrying', 30)
        expect(requestStatuses.get('g1')!.retryAttempt).toBe(2)
    })

    it('accumulates reasoning and responses across phase changes and stalls', () => {
        startStatus('g1', { kind: 'main', label: 'x', now: 0 })
        appendText('g1', { thinking: 'ab' }, 10)
        expect(requestStatuses.get('g1')?.phase).toBe('thinking')
        appendText('g1', { response: 'cd' }, 20)
        expect(requestStatuses.get('g1')?.phase).toBe('responding')
        markPhase('g1', 'stalled', 30)
        appendText('g1', { response: 'ef' }, 40)
        expect(requestStatuses.get('g1')).toMatchObject({
            phase: 'responding',
            thinkingText: 'ab',
            responseText: 'cdef',
        })
    })

    it('observes replayed projections without duplicating reasoning or response prefixes', () => {
        startStatus('g1', { kind: 'main', label: 'x', now: 0 })
        observeText('g1', { thinking: 'thought' }, 10)
        expect(requestStatuses.get('g1')!.phase).toBe('thinking')
        observeText('g1', { thinking: 'thought', response: 'first' }, 20)
        observeText('g1', { thinking: 'thought', response: 'first chunk' }, 30)

        const entry = requestStatuses.get('g1')!
        expect(entry.phase).toBe('responding')
        expect(entry.thinkingText).toBe('thought')
        expect(entry.responseText).toBe('first chunk')
        expect(entry.lastChunkAt).toBe(30)
    })

    it('replaces a badge with the same key', () => {
        startStatus('g1', { kind: 'main', label: 'x', now: 0 })
        addBadge('g1', { key: 'cache', text: 'hit 1k' })
        addBadge('g1', { key: 'cache', text: 'hit 12k' })
        expect(requestStatuses.get('g1')?.badges).toEqual([{ key: 'cache', text: 'hit 12k' }])
    })

    it('endStatus preserves provider usage over local token counts', async () => {
        startStatus('g1', { kind: 'main', label: 'x', now: 0 })
        appendText('g1', { response: 'hi' }, 10)
        endStatus('g1', 'done', { now: 100, usage: { responseTokens: 999, thinkingTokens: 3 } })
        await settleRequestStatusTokenization()
        const e = requestStatuses.get('g1')!
        expect(e).toMatchObject({ phase: 'done', responseTokens: 999, thinkingTokens: 3 })
    })

    it.each(['done', 'aborted'] as const)('keeps %s unchanged by late text and phase updates', outcome => {
        startStatus('g1', { kind: 'main', label: 'x', now: 0 })
        endStatus('g1', outcome, { now: 10 })
        appendText('g1', { response: 'late' }, 20)
        markPhase('g1', 'responding', 20)
        markPhase('g1', 'retrying', 30)
        expect(requestStatuses.get('g1')).toMatchObject({ phase: outcome, endedAt: 10, responseText: '' })
    })

    it.each([false, true])(
        'reopens failed attempts and restores cancellation (already aborted: %s)',
        alreadyAborted => {
            const controller = new AbortController()
            startStatus('g1', { kind: 'main', label: 'x', now: Date.now(), abortSignal: controller.signal })
            endStatus('g1', 'failed', { now: Date.now(), error: 'Synthetic failure' })
            vi.advanceTimersByTime(STATUS_TICK_MS)

            markPhase('g1', 'responding', Date.now())
            expect(requestStatuses.get('g1')?.phase).toBe('failed')
            if (alreadyAborted) controller.abort()
            markPhase('g1', 'retrying', Date.now(), controller.signal)
            expect(requestStatuses.get('g1')).toMatchObject({
                phase: alreadyAborted ? 'aborted' : 'retrying',
                retryAttempt: 1,
            })
            expect(requestStatuses.get('g1')?.error).toBeUndefined()
            if (!alreadyAborted) expect(requestStatuses.get('g1')?.endedAt).toBeUndefined()
            controller.abort()
            expect(requestStatuses.get('g1')?.phase).toBe('aborted')
        },
    )

    it('ignores updates for an unknown request', () => {
        markPhase('nope', 'thinking', 0)
        appendText('nope', { response: 'x' }, 0)
        addBadge('nope', { key: 'k', text: 't' })
        endStatus('nope', 'failed', { now: 0 })
        expect(requestStatuses.size).toBe(0)
    })
})

describe('tick-time tokenization', () => {
    it.each([
        {
            name: 'injected tokenizer',
            counter: async (text: string) => Math.ceil(text.length / 2),
            thinkingTokens: 2,
            responseTokens: 3,
        },
        { name: 'character estimate', counter: null, thinkingTokens: 1, responseTokens: 2 },
    ])('recounts accumulated text with the $name', async ({ counter, thinkingTokens, responseTokens }) => {
        const t0 = Date.now()
        setStatusTokenCounter(counter)
        startStatus('g1', { kind: 'main', label: 'x', now: t0 })
        appendText('g1', { thinking: 'aaaa', response: 'bbbbbb' }, t0)
        await refreshRequestStatusTokenCounts()
        expect(requestStatuses.get('g1')).toMatchObject({ thinkingTokens, responseTokens })
    })

    it('endStatus does a final recount when no usage is provided', async () => {
        setStatusTokenCounter(async text => text.length)
        startStatus('g1', { kind: 'main', label: 'x', now: 0 })
        appendText('g1', { response: 'hello' }, 10)
        endStatus('g1', 'done', { now: 20 })
        await settleRequestStatusTokenization()
        expect(requestStatuses.get('g1')!.responseTokens).toBe(5)
    })

    it('enriches an already-terminal server status with later provider usage', async () => {
        let release!: () => void
        const gate = new Promise<void>(resolve => {
            release = resolve
        })
        setStatusTokenCounter(async text => {
            await gate
            return text.length
        })
        startStatus('g1', { kind: 'main', label: 'x', now: 0 })
        appendText('g1', { response: 'hello' }, 10)

        endStatus('g1', 'done', { now: 20 })
        endStatus('g1', 'done', { now: 30, usage: { responseTokens: 42 } })
        release()
        await settleRequestStatusTokenization()

        const entry = requestStatuses.get('g1')!
        expect(entry.phase).toBe('done')
        expect(entry.endedAt).toBe(20)
        expect(entry.responseTokens).toBe(42)
    })

    it('final recount does not clobber a restarted request (retry reuses id)', async () => {
        let release!: () => void
        const gate = new Promise<void>(r => {
            release = r
        })
        setStatusTokenCounter(async text => {
            await gate
            return text.length
        })
        startStatus('g1', { kind: 'main', label: 'x', now: 0 })
        appendText('g1', { response: 'aaaaa' }, 10)
        endStatus('g1', 'done', { now: 20 })
        startStatus('g1', { kind: 'main', label: 'x', now: 30 })
        appendText('g1', { response: 'bb' }, 40)
        release()
        await settleRequestStatusTokenization()
        expect(requestStatuses.get('g1')).toMatchObject({
            phase: 'responding',
            responseText: 'bb',
            responseTokens: 0,
        })
    })
})

describe('request monitoring', () => {
    it.each([
        { phase: 'connecting', expected: 'connecting' },
        { phase: 'retrying', expected: 'retrying' },
        { phase: 'thinking', expected: 'stalled' },
        { phase: 'responding', expected: 'stalled' },
    ] as const)('monitors a quiet $phase request as $expected', ({ phase, expected }) => {
        startStatus('g1', { kind: 'main', label: 'Synthetic model', now: Date.now(), phase })
        vi.advanceTimersByTime(STALL_THRESHOLD_MS + STATUS_TICK_MS)
        expect(requestStatuses.get('g1')?.phase).toBe(expected)
    })

    it('keeps completed status stable and restarts ticking for new requests and retries', () => {
        const firstStartedAt = Date.now()
        startStatus('g1', { kind: 'main', label: 'x', now: firstStartedAt })
        endStatus('g1', 'done', { now: firstStartedAt + 10 })
        vi.advanceTimersByTime(STATUS_TICK_MS * 2)

        const secondStartedAt = Date.now()
        startStatus('g2', { kind: 'main', label: 'x', now: secondStartedAt })
        markPhase('g2', 'responding', secondStartedAt)
        vi.advanceTimersByTime(STALL_THRESHOLD_MS + STATUS_TICK_MS)
        expect(requestStatuses.get('g2')?.phase).toBe('stalled')
        endStatus('g2', 'failed', { now: Date.now() })
        vi.advanceTimersByTime(STATUS_TICK_MS)

        markPhase('g2', 'retrying', Date.now())
        appendText('g2', { response: 'Synthetic response' }, Date.now())
        vi.advanceTimersByTime(STALL_THRESHOLD_MS + STATUS_TICK_MS)
        expect(requestStatuses.get('g2')?.phase).toBe('stalled')
        expect(requestStatuses.get('g1')?.phase).toBe('done')
    })

    it('removes a request that exceeds the maximum lifetime', () => {
        const start = Date.now()
        startStatus('g1', { kind: 'main', label: 'x', now: start })
        markPhase('g1', 'responding', start)
        vi.advanceTimersByTime(STATUS_ABANDON_MS + 1000)
        expect(requestStatuses.has('g1')).toBe(false)
    })
})
