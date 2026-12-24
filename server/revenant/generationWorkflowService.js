function createGenerationWorkflowService(options) {
  const {
    finishGenerationWorkflow,
    cancelGenerationWorkflow,
    generationRuntimeJobs,
    markGenerationJobDone,
    abortHypaWorkflowExecution = () => {},
    abortWorkflowWork = () => {},
    commitWorkflowInput = async () => {
      throw new Error('Workflow input commit service unavailable')
    },
    updateGenerationWorkflowStep = () => false,
    getGenerationWorkflow = workflow => workflow,
    materializePartialWorkflow = async () => {},
    publishCanonicalWorkflowChat = async () => {},
    logger = console,
  } = options

  const terminations = new Map()

  async function abortJobs(jobs, terminalEvent) {
    const abortWaiters = []
    for (const item of jobs) {
      const job = generationRuntimeJobs.get(item.jobId)
      if (!job || job.done) continue
      job.abortController.abort()
      abortWaiters.push(job.cancelUpstream?.(job.abortController.signal.reason))

      // A queued job has no provider runner that can publish its terminal
      // state. Running jobs publish after their journal writer closes.
      if (item.status === 'queued' || !job.runPromise) {
        job.terminalEvent = terminalEvent
        markGenerationJobDone(job)
      } else {
        abortWaiters.push(job.runPromise)
      }
    }
    await Promise.allSettled(abortWaiters)
  }

  async function materializeFailedWorkflow(workflowId) {
    try {
      const result = await materializePartialWorkflow(workflowId)
      if (result && !result.alreadyMaterialized) return
    } catch (error) {
      logger.error(`[Revenant] Failed to keep the partial reply of ${workflowId}:`, error)
    }
    // Clients hold their preview until the canonical chat arrives.
    await publishCanonicalWorkflowChat(workflowId)
  }

  async function terminate(workflowId, status, { discardPartial = false } = {}) {
    if (status === 'completed') return { changed: finishGenerationWorkflow(workflowId, status), jobs: [] }
    const result = cancelGenerationWorkflow(workflowId, status)
    if (!result.changed) {
      if (status === 'cancelled') await materializePartialWorkflow(workflowId)
      return result
    }
    await Promise.allSettled([
      abortJobs(
        result.jobs,
        status === 'cancelled'
          ? {
              type: 'done',
              status: 'cancelled',
              partial: true,
              finishReason: 'workflow_cancelled',
            }
          : {
              type: 'error',
              status: 502,
              message: 'Generation workflow failed',
            },
      ),
      abortHypaWorkflowExecution(workflowId),
      abortWorkflowWork(workflowId),
    ])
    if (discardPartial) await publishCanonicalWorkflowChat(workflowId)
    else if (status === 'cancelled') await materializePartialWorkflow(workflowId)
    else await materializeFailedWorkflow(workflowId)
    return result
  }

  function terminateWorkflow(workflowId, status, options) {
    let termination = terminations.get(workflowId)
    if (!termination) {
      termination = terminate(workflowId, status, options).finally(() => terminations.delete(workflowId))
      terminations.set(workflowId, termination)
    }
    return termination
  }

  async function commitInput(workflow, input) {
    const step = workflow?.steps?.find(item => item.key === 'input.commit')
    if (!step || step.status !== 'pending') {
      const error = new Error('input.commit must be the pending workflow input boundary')
      error.httpStatus = 400
      throw error
    }
    try {
      const commit = await commitWorkflowInput({
        workflowId: workflow.workflowId,
        characterId: workflow.characterId,
        roomId: workflow.roomId,
        input,
      })
      updateGenerationWorkflowStep(workflow.workflowId, 'input.commit', {
        status: 'completed',
        metadata: {
          schemaVersion: 1,
          ...(commit?.etag ? { etag: commit.etag } : {}),
        },
      })
      return getGenerationWorkflow(workflow.workflowId)
    } catch (error) {
      updateGenerationWorkflowStep(workflow.workflowId, 'input.commit', {
        status: 'failed',
        metadata: { error: error?.message || 'Failed to commit workflow input' },
      })
      await terminateWorkflow(workflow.workflowId, 'failed')
      throw error
    }
  }
  return { terminateWorkflow, pendingTermination: workflowId => terminations.get(workflowId), commitInput }
}

function createGenerationJobCancellationService(options) {
  const {
    repository,
    generationRuntimeJobs,
    terminateGenerationWorkflow,
    notifyRevenantWorkflowUpdated = () => {},
    isJobActive,
  } = options

  async function cancel(jobId) {
    const persisted = repository.getGenerationJob(jobId, false)
    if (persisted?.jobType === 'model' && persisted.workflowId) {
      const result = await terminateGenerationWorkflow(persisted.workflowId, 'cancelled')
      notifyRevenantWorkflowUpdated(repository.getGenerationWorkflow(persisted.workflowId))
      return {
        success: true,
        workflowId: persisted.workflowId,
        ...(result.changed ? {} : { alreadyFinished: true }),
      }
    }
    const runtimeJob = generationRuntimeJobs.get(jobId)
    if (runtimeJob && !runtimeJob.done) {
      runtimeJob.abortController.abort()
      repository.finishGenerationJob(jobId, 'cancelled', 'user_cancelled')
    } else if (persisted && isJobActive(persisted.status)) {
      repository.finishGenerationJob(jobId, 'cancelled', 'user_cancelled')
    }
    repository.markGenerationMaterialized(jobId)
    return { success: true }
  }
  return { cancel }
}

export { createGenerationJobCancellationService, createGenerationWorkflowService }
