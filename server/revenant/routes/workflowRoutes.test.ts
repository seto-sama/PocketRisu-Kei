import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installRevenantWorkflowRoutes } from './workflowRoutes.js'
import { captureRoutes } from '../../testSupport/captureRoutes'
import { cancelGenerationWorkflow, createGenerationWorkflow, createSingleGenerationJob,
    getGenerationJob, getGenerationWorkflow } from '../generationDb.js'

const repository = { getGenerationWorkflow: vi.fn(), listGenerationWorkflowJobs: vi.fn() }
afterEach(() => vi.useRealTimers())

describe('generation workflow routes', () => {
    beforeEach(() => vi.resetAllMocks())

    it('includes consumed jobs from only the requested workflow without provider payloads', async () => {
        const route = captureRoutes(app => installRevenantWorkflowRoutes(app, { checkProxyAuth: async () => true,
            getWorkflowRequestStatusWorkflow: repository.getGenerationWorkflow,
            getWorkflowRequestStatusJobs: repository.listGenerationWorkflowJobs }))
        repository.getGenerationWorkflow.mockReturnValue({ workflowId: 'wf', roomId: 'room', status: 'active' })
        repository.listGenerationWorkflowJobs.mockReturnValue([
            { jobId: 'hypa', jobType: 'memory', status: 'generated', materializedAt: 100,
                generationInfo: { model: 'Summary' }, operationContext: { private: 'data' }, rawResponse: 'private' },
            { jobId: 'main', jobType: 'model', status: 'generating' },
        ])
        const send = vi.fn()
        await route('GET', '/api/generation/zodiacs/:workflowId/request-status')(
            { params: { workflowId: 'wf' } }, { send },
        )
        expect(repository.listGenerationWorkflowJobs).toHaveBeenCalledExactlyOnceWith('wf')
        const snapshot = send.mock.calls[0][0]
        expect(snapshot).toMatchObject({ workflowId: 'wf', status: 'active', jobs: [
            { jobId: 'hypa', status: 'generated', generationInfo: { model: 'Summary' } },
            { jobId: 'main', status: 'generating' },
        ] })
        expect(snapshot.jobs[0]).not.toHaveProperty('rawResponse')
        expect(snapshot.jobs[0]).not.toHaveProperty('operationContext')
    })

    it('expires abandoned chat submissions while preserving registered auxiliary and image workflows', async () => {
        vi.useFakeTimers({ toFake: ['Date'] })
        const now = Date.now()
        vi.setSystemTime(now - 31_000)
        const create = (workflowId: string, kind: string) => createGenerationWorkflow({
            workflowId, characterId: 'synthetic', roomId: workflowId,
            context: { kind }, plan: [{ key: 'model.main', kind: 'provider', order: 0,
                recoveryPolicy: 'replay_output', status: 'pending' }],
        })
        create('abandoned', 'chat-generation')
        create('image', 'image-generation')
        createSingleGenerationJob({ jobId: 'auxiliary', jobType: 'otherAx' })
        vi.setSystemTime(now)
        create('recent', 'chat-generation')
        const route = captureRoutes(app => installRevenantWorkflowRoutes(app, {
            checkProxyAuth: async () => true, requireSyncClientId: () => true,
            randomUUID: () => 'new-image', terminateGenerationWorkflow: cancelGenerationWorkflow,
        }))
        const send = vi.fn()
        await route('POST', '/api/generation/zodiacs')({ body: {
            characterId: 'synthetic', roomId: 'image-generation:room',
            plan: [{ key: 'image.generate', kind: 'image.generate', recoveryPolicy: 'replay_output' }],
            context: { kind: 'image-generation', operationId: 'new-image',
                target: { characterId: 'synthetic', roomId: 'room' } },
        } }, { send })

        expect(getGenerationWorkflow('abandoned').status).toBe('failed')
        for (const id of ['image', 'recent', 'request.auxiliary']) {
            expect(getGenerationWorkflow(id).status).toBe('active')
        }
        expect(getGenerationJob('auxiliary', false).status).toBe('queued')
        expect(send).toHaveBeenCalledWith({ workflow: expect.objectContaining({ workflowId: 'new-image' }) })
    })
})
