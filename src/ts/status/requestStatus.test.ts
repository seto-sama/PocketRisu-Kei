import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  appendText,
  clearStatus,
  endStatus,
  markPhase,
  observeText,
  requestStatusIdForJob,
  requestStatuses,
  settleRequestStatusTokenization,
  setStatusTokenCounter,
  startStatus,
  stopStatusTimer,
  STALL_THRESHOLD_MS,
  STATUS_TICK_MS,
} from './requestStatus'
import { getRequestCancellation } from './requestStatusActions'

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

  it.each(['done', 'aborted'] as const)('keeps %s unchanged by late text and phase updates', outcome => {
    startStatus('g1', { kind: 'main', label: 'x', now: 0 })
    endStatus('g1', outcome, { now: 10 })
    appendText('g1', { response: 'late' }, 20)
    markPhase('g1', 'responding', 20)
    markPhase('g1', 'retrying', 30)
    expect(requestStatuses.get('g1')).toMatchObject({ phase: outcome, endedAt: 10, responseText: '' })
  })

  it.each([false, true])('reopens failed attempts and restores cancellation (already aborted: %s)', alreadyAborted => {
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
  })
})

describe('tick-time tokenization', () => {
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
})
