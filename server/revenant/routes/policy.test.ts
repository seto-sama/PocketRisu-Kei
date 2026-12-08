import { describe, expect, it } from 'vitest'
import {
    UNREGISTERED_WORKFLOW_TIMEOUT_MS,
    findReusableActiveMainJob,
    getUnregisteredWorkflowRetryAfterMs,
    hasRegisteredMainJob,
    isUnregisteredWorkflowExpired,
    shouldSupersedeFailedActiveWorkflow,
} from './policy.js'

describe('generation route main-job race recovery', () => {
    const request = {
        jobType: 'model',
        workflowId: 'workflow-1',
        workflowStepKey: 'model.main',
        characterId: 'character-1',
        roomId: 'room-1',
    }

    it('reattaches a second workflow observer to the active main job', () => {
        const job = {
            jobId: 'job-1',
            ...request,
            status: 'generating',
        }

        expect(findReusableActiveMainJob([job], request)).toBe(job)
    })

    it('does not reuse a job from another workflow or a terminal job', () => {
        expect(findReusableActiveMainJob([
            { jobId: 'other', ...request, workflowId: 'workflow-2', status: 'generating' },
            { jobId: 'done', ...request, status: 'generated' },
        ], request)).toBeUndefined()
    })

    it('never expires an image workflow, which runs without a main job', () => {
        const workflow = { createdAt: 10_000, context: { kind: 'image-generation' } }
        const later = workflow.createdAt + UNREGISTERED_WORKFLOW_TIMEOUT_MS
        expect(isUnregisteredWorkflowExpired(workflow, [], later)).toBe(false)
        expect(getUnregisteredWorkflowRetryAfterMs(workflow, [], later)).toBeUndefined()
    })

    it('keeps a workflow private until its main job is registered', () => {
        const createdAt = 10_000
        expect(hasRegisteredMainJob([])).toBe(false)
        expect(isUnregisteredWorkflowExpired(
            { createdAt, context: { kind: 'chat-generation' } },
            [],
            createdAt + UNREGISTERED_WORKFLOW_TIMEOUT_MS - 1,
        )).toBe(false)
        expect(isUnregisteredWorkflowExpired(
            { createdAt, context: { kind: 'chat-generation' } },
            [],
            createdAt + UNREGISTERED_WORKFLOW_TIMEOUT_MS,
        )).toBe(true)

        const registered = [{ jobType: 'model' }]
        expect(hasRegisteredMainJob(registered)).toBe(true)
        expect(isUnregisteredWorkflowExpired(
            { createdAt, context: { kind: 'chat-generation' } },
            registered,
            createdAt + UNREGISTERED_WORKFLOW_TIMEOUT_MS,
        )).toBe(false)
        expect(getUnregisteredWorkflowRetryAfterMs(
            { createdAt, context: { kind: 'chat-generation' } },
            [],
            createdAt + 12_250,
        )).toBe(17_750)
        expect(getUnregisteredWorkflowRetryAfterMs(
            { createdAt, context: { kind: 'chat-generation' } },
            registered,
            createdAt + 12_250,
        )).toBeUndefined()
    })

    it('supersedes only failed workflows with no live main request', () => {
        const failed = {
            steps: [{ key: 'message.materialize', status: 'failed' }],
        }
        expect(shouldSupersedeFailedActiveWorkflow(failed, [
            { jobType: 'model', status: 'generated' },
        ])).toBe(true)
        expect(shouldSupersedeFailedActiveWorkflow(failed, [
            { jobType: 'model', status: 'generating' },
        ])).toBe(false)
        expect(shouldSupersedeFailedActiveWorkflow({
            steps: [{ key: 'message.materialize', status: 'pending' }],
        }, [
            { jobType: 'model', status: 'generated' },
        ])).toBe(false)
    })
})
