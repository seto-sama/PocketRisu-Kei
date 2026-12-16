import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
    clearStatus,
    markPhase,
    requestStatuses,
    settleRequestStatusTokenization,
    stopStatusTimer,
} from '../../../status/requestStatus'
import {
    appendRevenantJobRequestText,
    finishRevenantJobRequestStatus,
    registerRevenantRequestStatus,
    resetRevenantRequestStatusSessionsForTest,
} from '../jobStatus'
import { observeRevenantWorkflowRequests } from './requestStatus'
import type { RevenantWorkflowRequestJob } from '../types'

const mocks = vi.hoisted(() => ({ snapshot: vi.fn() }))
vi.mock('../../../storage/database.svelte', () => ({ getDatabase: () => ({ showRequestStatus: true }) }))
vi.mock('./workflow', () => ({ getRevenantWorkflowRequestStatus: mocks.snapshot }))

let observation: AbortController
beforeEach(() => {
    observation = new AbortController()
    vi.useFakeTimers()
    vi.setSystemTime(100)
    resetRevenantRequestStatusSessionsForTest()
    vi.resetAllMocks()
})
afterEach(async () => {
    observation.abort()
    await vi.advanceTimersByTimeAsync(500)
    await settleRequestStatusTokenization()
    for (const id of requestStatuses.keys()) clearStatus(id)
    stopStatusTimer()
    vi.clearAllTimers()
    vi.useRealTimers()
})

const job = (
    id: string,
    jobType: RevenantWorkflowRequestJob['jobType'],
    status: RevenantWorkflowRequestJob['status'],
): RevenantWorkflowRequestJob => ({
    jobId: id,
    chatId: id,
    workflowId: 'workflow',
    roomId: 'room',
    jobType,
    status,
    generationInfo: { model: id + ' model' },
    createdAt: 10,
})

describe('workflow request status', () => {
    it('keeps stale failures from overwriting a retry and its recovered toast', async () => {
        const chatId = 'synthetic-message'
        const first = { ...job('first', 'model', 'failed'), chatId, createdAt: 10, error: 'HTTP 429' }
        const second = { ...job('second', 'model', 'generating'), chatId, createdAt: 30 }
        const register = (attempt: RevenantWorkflowRequestJob) =>
            registerRevenantRequestStatus({
                jobId: attempt.jobId,
                statusId: chatId,
                workflowId: 'workflow',
                roomId: 'room',
                kind: 'main',
                label: 'Synthetic model',
                startedAt: attempt.createdAt,
            })
        register(first)
        finishRevenantJobRequestStatus(first.jobId, { status: 'failed', finishReason: first.error })
        markPhase(chatId, 'retrying', 20)
        let resolveStaleSnapshot!: (snapshot: unknown) => void
        mocks.snapshot.mockImplementationOnce(
            () =>
                new Promise(resolve => {
                    resolveStaleSnapshot = resolve
                }),
        )
        observeRevenantWorkflowRequests('workflow', observation.signal)
        register(second)
        appendRevenantJobRequestText(second.jobId, { response: 'Synthetic answer' })
        resolveStaleSnapshot({ roomId: 'room', status: 'active', jobs: [first] })
        await vi.advanceTimersByTimeAsync(0)
        expect(requestStatuses.get(chatId)).toMatchObject({
            phase: 'responding',
            responseText: 'Synthetic answer',
        })
        expect(requestStatuses.get(chatId)?.error).toBeUndefined()

        clearStatus(chatId)
        mocks.snapshot.mockResolvedValue({ roomId: 'room', status: 'active', jobs: [second, first] })
        await vi.advanceTimersByTimeAsync(500)
        appendRevenantJobRequestText(second.jobId, { response: 'Synthetic recovered answer' })
        expect(requestStatuses.get(chatId)).toMatchObject({
            phase: 'responding',
            responseText: 'Synthetic recovered answer',
        })
        mocks.snapshot.mockResolvedValue({
            roomId: 'room',
            status: 'completed',
            jobs: [first, { ...second, status: 'generated' }],
        })
        await vi.advanceTimersByTimeAsync(500)
        expect(requestStatuses.get(chatId)).toMatchObject({ phase: 'done' })
        expect(requestStatuses.get(chatId)?.error).toBeUndefined()
    })

    it('follows job states and closes pending toasts when the workflow is cancelled', async () => {
        mocks.snapshot
            .mockResolvedValueOnce({
                roomId: 'room',
                status: 'active',
                jobs: [job('hypa', 'memory', 'generating'), job('main', 'model', 'queued')],
            })
            .mockResolvedValueOnce({
                roomId: 'room',
                status: 'active',
                jobs: [
                    job('hypa', 'memory', 'generated'),
                    job('main', 'model', 'generating'),
                    job('aux', 'submodel', 'generating'),
                ],
            })
            .mockResolvedValue({
                roomId: 'room',
                status: 'cancelled',
                jobs: [
                    job('hypa', 'memory', 'generated'),
                    job('main', 'model', 'failed'),
                    job('aux', 'submodel', 'generating'),
                ],
            })
        observeRevenantWorkflowRequests('workflow', observation.signal)
        observeRevenantWorkflowRequests('workflow', observation.signal)
        await vi.advanceTimersByTimeAsync(0)
        expect([...requestStatuses.keys()]).toEqual(['hypa'])
        expect(requestStatuses.get('hypa')).toMatchObject({ kind: 'memory', label: 'hypa model', phase: 'connecting' })
        await vi.advanceTimersByTimeAsync(500)
        expect(requestStatuses.get('hypa')?.phase).toBe('done')
        expect(requestStatuses.get('main')).toMatchObject({ kind: 'main', phase: 'connecting' })
        expect(requestStatuses.get('aux')).toMatchObject({ kind: 'sub', phase: 'connecting' })
        await vi.advanceTimersByTimeAsync(500)
        expect(requestStatuses.get('main')?.phase).toBe('failed')
        expect(requestStatuses.get('aux')?.phase).toBe('aborted')
        await vi.advanceTimersByTimeAsync(1000)
        expect(mocks.snapshot).toHaveBeenCalledTimes(3)
    })
})
