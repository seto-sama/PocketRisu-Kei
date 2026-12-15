import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveRecoverableAuxiliaryGeneration } from './auxiliary'
import { prepareRevenantTranslationRequest, recoverRevenantTranslationJobs } from './recovery/translationRecovery'
import { subscribeRecoverableGeneration } from './transport/stream'
import { observeRevenantJobRequestText } from './jobStatus'
import type { RecoverableAuxiliaryJob } from './types'

vi.mock('./transport/client', () => ({
    createRevenantGenerationAuth: async () => 'auth',
    isRevenantGenerationLocallyObserved: () => false,
    setRevenantGenerationLocallyObserved: vi.fn(),
    consumeRevenantGenerationJob: vi.fn(),
}))
vi.mock('./transport/stream', () => ({ subscribeRecoverableGeneration: vi.fn() }))
vi.mock('./jobStatus', () => ({ observeRevenantJobRequestText: vi.fn() }))

const job: RecoverableAuxiliaryJob = {
    jobId: 'translation-1',
    chatId: 'aux-1',
    jobType: 'translate',
    status: 'generating',
    characterId: 'character-1',
    roomId: 'room-1',
    createdAt: 1,
    updatedAt: 2,
    operationContext: prepareRevenantTranslationRequest('source', false).operationContext,
}

describe('recoverable auxiliary projection', () => {
    afterEach(() => {
        vi.unstubAllGlobals()
        vi.clearAllMocks()
    })

    it('does not replay a terminal error body as generated model output', async () => {
        const failed = { ...job, status: 'failed' as const, rawBytes: 100 }
        await expect(resolveRecoverableAuxiliaryGeneration(failed)).resolves.toEqual(failed)
        expect(subscribeRecoverableGeneration).not.toHaveBeenCalled()
    })

    it('shares live progress with late subscribers and caches only the final projection', async () => {
        const stop = vi.fn()
        const subscribe = vi.mocked(subscribeRecoverableGeneration)
        subscribe.mockReturnValue(stop)
        const cache = { get: async () => null, store: vi.fn() }
        let finish!: (response: Response) => void
        const pending = new Promise<Response>(resolve => {
            finish = resolve
        })
        vi.stubGlobal('fetch', async (url: string) =>
            url.endsWith('/' + job.jobId) ? pending : Response.json({ jobs: [job] }),
        )

        const background = recoverRevenantTranslationJobs(cache)
        await vi.waitFor(() => expect(subscribe).toHaveBeenCalledOnce())
        const handlers = subscribe.mock.calls[0][1]
        const progress = { thinking: '', response: 'partial' }
        handlers.onProgress?.(progress)
        handlers.onContent?.('partial')
        expect(observeRevenantJobRequestText).toHaveBeenCalledWith(job.jobId, progress)

        const onSnapshot = vi.fn()
        const onJobUpdate = vi.fn()
        const visible = recoverRevenantTranslationJobs(cache, { force: true, onSnapshot, onJobUpdate })
        await vi.waitFor(() => expect(onSnapshot).toHaveBeenCalledWith('partial'))
        expect(onJobUpdate).toHaveBeenCalledWith(job)
        handlers.onContent?.('partial update')
        expect(onSnapshot).toHaveBeenLastCalledWith('partial update')
        expect(cache.store).not.toHaveBeenCalled()

        finish(Response.json({ ...job, status: 'generated', projection: { content: 'final' } }))
        await Promise.all([background, visible])
        expect(subscribe).toHaveBeenCalledOnce()
        expect(stop).toHaveBeenCalledOnce()
        expect(cache.store).toHaveBeenCalledExactlyOnceWith('source', 'final')
    })
})
