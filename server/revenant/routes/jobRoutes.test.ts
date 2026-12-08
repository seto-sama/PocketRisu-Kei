// @vitest-environment node
import { encodeGenerationRequest } from '../../../src/ts/process/revenant/transport/protocol'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installRevenantJobRoutes } from './jobRoutes.js'
import { captureRoutes } from '../../testSupport/captureRoutes'

const repository = {
    getGenerationWorkflow: vi.fn(),
    createGenerationJob: vi.fn(),
    getGenerationJob: vi.fn(),
    setGenerationJobProviderResult: vi.fn(),
    finishGenerationJob: vi.fn(),
    markGenerationMaterialized: vi.fn(),
}

function installRoutes(overrides: Record<string, any> = {}) {
    return captureRoutes(app => installRevenantJobRoutes(app, {
        checkProxyAuth: async () => true,
        requireSyncClientId: () => true,
        generationRuntimeJobs: new Map(),
        terminateGenerationWorkflow: vi.fn(),
        ...repository,
        ...overrides,
    }))
}

beforeEach(() => vi.resetAllMocks())

describe('generation job creation route', () => {
    it('returns the durable creation time used by client timers', async () => {
        repository.createGenerationJob.mockReturnValue({
            jobId: 'job-1',
            createdAt: 1234,
        })
        const runGenerationProviderJob = vi.fn().mockResolvedValue(undefined)

        const route = installRoutes({
            sanitizeGenerationTargetUrl: vi.fn((url: string) => url),
            normalizeForwardHeaders: vi.fn(() => ({})),
            createGenerationRuntimeJob: vi.fn(() => ({ heartbeatSec: 30 })),
            runGenerationProviderJob,
            scheduleGenerationDispatch: vi.fn(),
            scheduleHypaWorkflowExecution: vi.fn(),
            countActiveProviderJobs: vi.fn(() => 0),
            capacity: { maxActiveWorkflows: 5, maxActiveProviderJobs: 10 },
            randomUUID: vi.fn(() => 'job-1'),
            createSingleGenerationJob: repository.createGenerationJob,
        })
        const send = vi.fn()

        await route('POST', '/api/generation/kometes')(
            {
                body: Buffer.from(encodeGenerationRequest({
                    url: 'https://provider.example/v1beta/models/gemini-test:generateContent',
                    adapterKind: 'google-gemini',
                    body: Uint8Array.of(0, 255, 128, 10),
                })),
                headers: {},
            },
            { send, status: vi.fn() },
            vi.fn(),
        )

        expect([...runGenerationProviderJob.mock.calls[0][1].body]).toEqual([0, 255, 128, 10])
        expect(send).toHaveBeenCalledWith({
            jobId: 'job-1',
            createdAt: 1234,
            heartbeatSec: 30,
        })
    })
})

describe('generation journal snapshot route', () => {
    it('returns one immutable journal snapshot with its live-tail offset', async () => {
        const bytes = Buffer.from('already received')
        repository.getGenerationJob.mockReturnValue({
            jobId: 'job-1', workflowId: 'workflow-1', status: 'generating',
        })
        const readAll = vi.fn(() => bytes)
        const route = installRoutes({
            generationJournalStore: { readAll },
        })
        const set = vi.fn()
        const send = vi.fn()

        await route('GET', '/api/generation/kometes/:jobId/journal/snapshot')(
            { params: { jobId: 'job-1' }, query: { format: 'events' } },
            { set, send, status: vi.fn() },
        )

        expect(readAll).toHaveBeenCalledWith('workflow-1', 'job-1', 'events')
        expect(set).toHaveBeenCalledWith('x-risu-journal-offset', String(bytes.length))
        expect(send).toHaveBeenCalledWith(bytes)
    })
})

describe('generation job cancellation route', () => {
    it('publishes terminal workflow state only after server cancellation settles', async () => {
        repository.getGenerationJob.mockReturnValue({
            jobId: 'job-1',
            jobType: 'model',
            workflowId: 'workflow-1',
            status: 'generating',
        })
        repository.getGenerationWorkflow.mockReturnValue({
            workflowId: 'workflow-1',
            status: 'cancelled',
        })
        let settleCancellation!: () => void
        const terminateGenerationWorkflow = vi.fn(() => new Promise(resolve => {
            settleCancellation = () => resolve({ changed: true, jobs: [{ jobId: 'job-1' }] })
        }))
        const notifyRevenantWorkflowUpdated = vi.fn()

        const route = installRoutes({
            terminateGenerationWorkflow,
            notifyRevenantWorkflowUpdated,
        })

        const send = vi.fn()
        const request = route('POST', '/api/generation/kometes/:jobId/cancel')(
            { params: { jobId: 'job-1' } },
            { send },
        )
        await Promise.resolve()
        expect(notifyRevenantWorkflowUpdated).not.toHaveBeenCalled()

        settleCancellation()
        await request
        expect(terminateGenerationWorkflow).toHaveBeenCalledWith('workflow-1', 'cancelled')
        expect(repository.markGenerationMaterialized).not.toHaveBeenCalled()
        expect(repository.finishGenerationJob).not.toHaveBeenCalled()
        expect(notifyRevenantWorkflowUpdated).toHaveBeenCalledExactlyOnceWith({ workflowId: 'workflow-1', status: 'cancelled' })
        expect(send).toHaveBeenCalledWith({ success: true, workflowId: 'workflow-1' })
    })

    it.each([undefined, 'cancelled'])('acknowledges standalone or abandoned terminal jobs (workflow=%s)', async status => {
        repository.getGenerationJob.mockReturnValue({
            jobId: 'job-1', jobType: 'model', status: 'generated',
            workflowId: status ? 'workflow-1' : undefined,
        })
        repository.getGenerationWorkflow.mockReturnValue({ workflowId: 'workflow-1', status })
        repository.markGenerationMaterialized.mockReturnValue(true)
        const route = installRoutes()
        const send = vi.fn()
        await route('POST', '/api/generation/kometes/:jobId/consume')(
            { params: { jobId: 'job-1' } }, { send, status: vi.fn() },
        )
        expect(repository.markGenerationMaterialized).toHaveBeenCalledWith('job-1')
        expect(send).toHaveBeenCalledWith({ success: true })
    })

    it('keeps workflow-owned main jobs behind canonical materialization', async () => {
        repository.getGenerationJob.mockReturnValue({
            jobId: 'job-1',
            jobType: 'model',
            workflowId: 'workflow-1',
            status: 'generated',
        })
        repository.getGenerationWorkflow.mockReturnValue({
            workflowId: 'workflow-1',
            status: 'active',
        })

        const route = installRoutes()

        const send = vi.fn()
        const status = vi.fn(() => ({ send }))
        await route('POST', '/api/generation/kometes/:jobId/consume')(
            { params: { jobId: 'job-1' } },
            { send, status },
        )

        expect(status).toHaveBeenCalledWith(400)
        expect(repository.markGenerationMaterialized).not.toHaveBeenCalled()
    })


})

describe('provider result route', () => {
    function installProjectionRoute(job: any, workflow: any, generationRuntimeJobs = new Map()) {
        repository.getGenerationJob.mockReturnValue(job)
        repository.getGenerationWorkflow.mockReturnValue(workflow)
        const scheduleRevenantPostprocess = vi.fn()
        const route = installRoutes({
            generationRuntimeJobs,
            scheduleRevenantPostprocess,
        })
        return { handler: route('PUT', '/api/generation/kometes/:jobId/provider-result'), scheduleRevenantPostprocess }
    }

    const pendingJob = {
        jobId: 'job-1',
        jobType: 'model',
        workflowId: 'workflow-1',
        workflowStepKey: 'model.main',
        status: 'generated',
        materializedAt: null,
        adapterKind: 'openai-compatible',
        rawBytes: 123,
        projection: {
            source: 'server',
            adapterKind: 'openai-compatible',
            journalBytes: 123,
            awaitingProviderResult: true,
        },
    }
    const providerWorkflow = {
        workflowId: 'workflow-1',
        status: 'active',
        context: {
            kind: 'chat-generation',
            postprocess: { providerBackend: 'http' },
        },
    }

    it('waits for the final journal before persisting provider output and scheduling postprocessing', async () => {
        repository.setGenerationJobProviderResult.mockReturnValue(true)
        let finishProvider!: () => void
        const runPromise = new Promise<void>(resolve => { finishProvider = resolve })
        const { handler, scheduleRevenantPostprocess } = installProjectionRoute(
            { ...pendingJob, status: 'generating', projection: undefined },
            providerWorkflow,
            new Map([['job-1', { runPromise }]]),
        )
        const send = vi.fn()
        const response: any = { send, status: vi.fn(() => response) }

        const completion = handler(
            { params: { jobId: 'job-1' }, body: { content: 'final provider text' } },
            response,
        )

        await expect.poll(() => repository.getGenerationJob).toHaveBeenCalled()
        expect(repository.setGenerationJobProviderResult).not.toHaveBeenCalled()
        repository.getGenerationJob.mockReturnValue(pendingJob)
        finishProvider()
        await completion

        expect(repository.setGenerationJobProviderResult).toHaveBeenCalledWith('job-1', {
            schemaVersion: 1,
            source: 'provider',
            adapterKind: 'openai-compatible',
            content: 'final provider text',
            journalBytes: 123,
        })
        expect(scheduleRevenantPostprocess).toHaveBeenCalledOnce()
        expect(send).toHaveBeenCalledWith({ success: true })
    })

    it('ignores a final provider result after a normal server projection completed the workflow', async () => {
        const { handler, scheduleRevenantPostprocess } = installProjectionRoute(
            {
                ...pendingJob,
                status: 'generated',
                materializedAt: 1234,
                projection: { ...pendingJob.projection, content: 'server text', awaitingProviderResult: false },
            },
            { ...providerWorkflow, status: 'completed' },
        )
        const send = vi.fn()
        const response: any = { send, status: vi.fn(() => response) }

        await handler(
            { params: { jobId: 'job-1' }, body: { content: 'late provider text' } },
            response,
        )

        expect(repository.setGenerationJobProviderResult).not.toHaveBeenCalled()
        expect(scheduleRevenantPostprocess).not.toHaveBeenCalled()
        expect(send).toHaveBeenCalledWith({ success: true, ignored: true })
    })

    it('rejects blank results, finalized pending workflows, and the wrong workflow kind', async () => {
        for (const [content, workflow, expected] of [
            ['  ', providerWorkflow, 400],
            ['late text', { ...providerWorkflow, status: 'completed' }, 409],
            ['text', { ...providerWorkflow, context: { kind: 'llm-request', postprocess: { providerBackend: 'http' } } }, 409],
        ] as const) {
            const { handler } = installProjectionRoute(pendingJob, workflow)
            const response: any = { send: vi.fn(), status: vi.fn(() => response) }
            await handler({ params: { jobId: 'job-1' }, body: { content } }, response)
            expect(response.status).toHaveBeenCalledWith(expected)
            expect(repository.setGenerationJobProviderResult).not.toHaveBeenCalled()
        }
    })
})
