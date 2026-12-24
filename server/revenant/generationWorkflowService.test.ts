import { describe, expect, it, vi } from 'vitest'
import { createGenerationJobCancellationService, createGenerationWorkflowService } from './generationWorkflowService.js'

describe('generation workflow service', () => {
  it('cancels every queued/running child and waits for upstream shutdown', async () => {
    let settleRunning!: () => void
    const queuedController = new AbortController()
    const runningController = new AbortController()
    const queuedAbort = vi.spyOn(queuedController, 'abort')
    const runningAbort = vi.spyOn(runningController, 'abort')
    const queued = {
      done: false,
      terminalEvent: null as unknown,
      abortController: queuedController,
    }
    const running = {
      done: false,
      runPromise: new Promise<void>(resolve => {
        settleRunning = resolve
      }),
      abortController: runningController,
      cancelUpstream: vi.fn(() => Promise.resolve()),
    }
    const markGenerationJobDone = vi.fn((job: any) => {
      job.done = true
    })
    const abortHypaWorkflowExecution = vi.fn()
    const abortWorkflowWork = vi.fn(async () => {})
    const materializePartialWorkflow = vi.fn(async () => {})
    const service = createGenerationWorkflowService({
      finishGenerationWorkflow: vi.fn(),
      cancelGenerationWorkflow: vi.fn(() => ({
        changed: true,
        jobs: [
          { jobId: 'queued', status: 'queued' },
          { jobId: 'running', status: 'generating' },
        ],
      })),
      generationRuntimeJobs: new Map([
        ['queued', queued],
        ['running', running],
      ]),
      markGenerationJobDone,
      abortHypaWorkflowExecution,
      abortWorkflowWork,
      materializePartialWorkflow,
    })
    let terminationSettled = false
    const termination = service.terminateWorkflow('workflow-1', 'cancelled').then(result => {
      terminationSettled = true
      return result
    })
    await Promise.resolve()
    expect(terminationSettled).toBe(false)
    expect(abortHypaWorkflowExecution).toHaveBeenCalledWith('workflow-1')
    expect(abortWorkflowWork).toHaveBeenCalledWith('workflow-1')
    expect(queuedAbort).toHaveBeenCalledOnce()
    expect(runningAbort).toHaveBeenCalledOnce()
    expect(running.cancelUpstream).toHaveBeenCalledOnce()
    expect(queued.terminalEvent).toMatchObject({
      type: 'done',
      status: 'cancelled',
      finishReason: 'workflow_cancelled',
    })
    expect(markGenerationJobDone).toHaveBeenCalledWith(queued)
    expect(markGenerationJobDone).not.toHaveBeenCalledWith(running)
    settleRunning()
    expect((await termination).changed).toBe(true)
    expect(materializePartialWorkflow).toHaveBeenCalledWith('workflow-1')
  })

  it('commits the durable chat input and records its canonical etag before generation', async () => {
    const committedWorkflow = { workflowId: 'workflow-1', status: 'active' }
    const commitWorkflowInput = vi.fn(async () => ({ etag: 'committed-etag' }))
    const updateGenerationWorkflowStep = vi.fn()
    const getGenerationWorkflow = vi.fn(() => committedWorkflow)
    const service = createGenerationWorkflowService({
      finishGenerationWorkflow: vi.fn(),
      cancelGenerationWorkflow: vi.fn(),
      generationRuntimeJobs: new Map(),
      markGenerationJobDone: vi.fn(),
      commitWorkflowInput,
      updateGenerationWorkflowStep,
      getGenerationWorkflow,
    })
    const workflow = {
      workflowId: 'workflow-1',
      characterId: 'character-1',
      roomId: 'room-1',
      steps: [{ key: 'input.commit', status: 'pending' }],
    }
    const input = {
      schemaVersion: 1,
      chat: { id: 'room-1', message: [{ role: 'user', data: 'durable input' }] },
      expectedEtag: 'previous-etag',
    }
    await expect(service.commitInput(workflow, input)).resolves.toBe(committedWorkflow)
    expect(commitWorkflowInput).toHaveBeenCalledWith({
      workflowId: 'workflow-1',
      characterId: 'character-1',
      roomId: 'room-1',
      input,
    })
    expect(updateGenerationWorkflowStep).toHaveBeenCalledWith('workflow-1', 'input.commit', {
      status: 'completed',
      metadata: { schemaVersion: 1, etag: 'committed-etag' },
    })
  })

  it.each([
    ['cannot be kept', undefined, 1],
    ['is superseded by a new request', { discardPartial: true }, 0],
  ])('publishes the canonical chat when the partial reply of a failed workflow %s', async (_, options, attempts) => {
    const materializePartialWorkflow = vi.fn(async () => {
      throw new Error('undecodable')
    })
    const publishCanonicalWorkflowChat = vi.fn()
    const service = createGenerationWorkflowService({
      finishGenerationWorkflow: vi.fn(),
      cancelGenerationWorkflow: () => ({ changed: true, jobs: [] }),
      generationRuntimeJobs: new Map(),
      markGenerationJobDone: vi.fn(),
      materializePartialWorkflow,
      publishCanonicalWorkflowChat,
      logger: { error: vi.fn() },
    })
    await service.terminateWorkflow('workflow-1', 'failed', options)
    expect(materializePartialWorkflow).toHaveBeenCalledTimes(attempts)
    expect(publishCanonicalWorkflowChat).toHaveBeenCalledExactlyOnceWith('workflow-1')
  })

  it('fails the workflow when its input commit conflicts', async () => {
    const conflict = Object.assign(new Error('input conflict'), { httpStatus: 409 })
    const updateGenerationWorkflowStep = vi.fn()
    const cancelGenerationWorkflow = vi.fn(() => ({ changed: true, jobs: [] }))
    const publishCanonicalWorkflowChat = vi.fn(async () => true)
    const service = createGenerationWorkflowService({
      finishGenerationWorkflow: vi.fn(),
      cancelGenerationWorkflow,
      generationRuntimeJobs: new Map(),
      markGenerationJobDone: vi.fn(),
      commitWorkflowInput: vi.fn(async () => {
        throw conflict
      }),
      updateGenerationWorkflowStep,
      publishCanonicalWorkflowChat,
    })
    const workflow = {
      workflowId: 'workflow-1',
      characterId: 'character-1',
      roomId: 'room-1',
      steps: [{ key: 'input.commit', status: 'pending' }],
    }
    await expect(
      service.commitInput(workflow, {
        schemaVersion: 1,
        chat: { id: 'room-1', message: [] },
      }),
    ).rejects.toBe(conflict)
    expect(updateGenerationWorkflowStep).toHaveBeenCalledWith('workflow-1', 'input.commit', {
      status: 'failed',
      metadata: { error: 'input conflict' },
    })
    expect(cancelGenerationWorkflow).toHaveBeenCalledWith('workflow-1', 'failed')
    expect(publishCanonicalWorkflowChat).toHaveBeenCalledWith('workflow-1')
  })
})

describe('generation job cancellation service', () => {
  it('routes workflow-owned model cancellation through workflow materialization', async () => {
    const workflow = { workflowId: 'workflow-1', status: 'cancelled' }
    const repository = {
      getGenerationJob: vi.fn(() => ({
        jobId: 'job-1',
        jobType: 'model',
        workflowId: 'workflow-1',
      })),
      getGenerationWorkflow: vi.fn(() => workflow),
      finishGenerationJob: vi.fn(),
      markGenerationMaterialized: vi.fn(),
    }
    const terminateGenerationWorkflow = vi.fn(async () => ({ changed: true }))
    const notifyRevenantWorkflowUpdated = vi.fn()
    const service = createGenerationJobCancellationService({
      repository,
      generationRuntimeJobs: new Map(),
      terminateGenerationWorkflow,
      notifyRevenantWorkflowUpdated,
      isJobActive: () => true,
    })
    await expect(service.cancel('job-1')).resolves.toEqual({
      success: true,
      workflowId: 'workflow-1',
    })
    expect(terminateGenerationWorkflow).toHaveBeenCalledWith('workflow-1', 'cancelled')
    expect(notifyRevenantWorkflowUpdated).toHaveBeenCalledWith(workflow)
    expect(repository.markGenerationMaterialized).not.toHaveBeenCalled()
  })

  it('cancels and consumes standalone jobs without workflow policy in the route', async () => {
    const abort = vi.fn()
    const repository = {
      getGenerationJob: vi.fn(() => ({ jobId: 'job-1', jobType: 'submodel' })),
      getGenerationWorkflow: vi.fn(),
      finishGenerationJob: vi.fn(),
      markGenerationMaterialized: vi.fn(),
    }
    const service = createGenerationJobCancellationService({
      repository,
      generationRuntimeJobs: new Map([
        [
          'job-1',
          {
            done: false,
            abortController: { abort },
          },
        ],
      ]),
      terminateGenerationWorkflow: vi.fn(),
      isJobActive: () => true,
    })
    await expect(service.cancel('job-1')).resolves.toEqual({ success: true })
    expect(abort).toHaveBeenCalledOnce()
    expect(repository.finishGenerationJob).toHaveBeenCalledWith('job-1', 'cancelled', 'user_cancelled')
    expect(repository.markGenerationMaterialized).toHaveBeenCalledWith('job-1')
  })
})
