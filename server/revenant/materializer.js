import { CHAT_SNAPSHOT_STEPS, POSTPROCESS_STEPS, mergeStageMutations } from './postprocessSteps.js'
import { addSelectedMemoryTokens, finalizeGenerationInfo } from './generationInfo.js'
import { applyGeneratedMessage } from './postprocessPipeline.js'
import { resolveRevenantPostprocessRecipe } from './generation.js'
import { apiErrorMessage, codes } from '../utils/apiErrors.js'
import { isGenerationProjectionCurrent, projectGenerationJournal } from './generationProjection.js'

class RevenantMaterializationError extends Error {
  constructor(status, message, options = {}) {
    super(message)
    this.name = 'RevenantMaterializationError'
    this.status = status
    this.conflicts = options.conflicts
    this.action = options.action
    this.cancelled = options.cancelled
  }
}

function completedServerChat(steps) {
  for (const key of CHAT_SNAPSHOT_STEPS.toReversed()) {
    const step = steps.get(key)
    if (step?.status === 'completed' && step.metadata?.chat?.id && Array.isArray(step.metadata.chat.message)) {
      return step.metadata.chat
    }
  }
  return undefined
}

function completedServerMutationPatch(steps) {
  const patch = {}
  for (const key of POSTPROCESS_STEPS) {
    const step = steps.get(key)
    if (step?.status === 'completed') mergeStageMutations(patch, step.metadata?.mutations)
  }
  return Object.keys(patch).length > 0 ? structuredClone(patch) : undefined
}

function buildPostprocessedResult(job, workflow) {
  const steps = new Map((workflow?.steps || []).map(step => [step.key, step]))
  const serverChat = completedServerChat(steps)
  if (!serverChat) return undefined
  const chat = { ...serverChat, message: serverChat.message.slice(), isStreaming: false }
  const messageIndex = chat.message.findIndex(message => message?.chatId === job.chatId)
  const message = messageIndex >= 0 ? structuredClone(chat.message[messageIndex]) : undefined
  if (message && typeof message.data !== 'string') return undefined
  if (message) {
    chat.message[messageIndex] = message
    finalizeGenerationInfo(message, workflow, job.completedAt || job.updatedAt)
  }
  const memoryStep = steps.get('memory.hypav3')
  const hypaMemory = memoryStep?.status === 'completed' ? memoryStep.metadata?.hypaMemory : undefined
  if (hypaMemory && typeof hypaMemory === 'object' && Array.isArray(hypaMemory.summaries)) {
    chat.hypaV3Data = structuredClone(hypaMemory)
  }
  return { chat, message, mutationPatch: completedServerMutationPatch(steps) }
}

function applyMutationPatch(database, characterId, patch) {
  if (!database || !patch) return false
  let changed = false
  if (patch.character && typeof patch.character === 'object') {
    const character = database.characters?.find(item => item?.chaId === characterId)
    if (character) {
      for (const field of ['name', 'desc', 'firstMessage', 'backgroundHTML', 'replaceGlobalNote', 'globalLore']) {
        if (Object.prototype.hasOwnProperty.call(patch.character, field)) {
          character[field] = structuredClone(patch.character[field])
          changed = true
        }
      }
    }
  }
  if (patch.database && typeof patch.database === 'object') {
    for (const field of ['personaPrompt', 'personas', 'globalChatVariables']) {
      if (Object.prototype.hasOwnProperty.call(patch.database, field)) {
        database[field] = structuredClone(patch.database[field])
        changed = true
      }
    }
  }
  return changed
}

function createRevenantMaterializer(options) {
  const { repository } = options
  const {
    getGenerationJob,
    getGenerationWorkflow,
    getGenerationWorkflowInputChat,
    listGenerationWorkflowJobs,
    getEarlierRecoverableGenerationWorkflowJob,
    markGenerationMaterialized,
    readGenerationJobRaw = () => Buffer.alloc(0),
    replaceGenerationJobEvents = () => false,
    setGenerationJobProjection = () => false,
    setGenerationJobProjectionError = () => false,
  } = repository
  const { canonicalChatService } = options

  async function commitGenerationResult({ job, ...result }) {
    try {
      return await canonicalChatService.commitGenerationResult({
        ...result,
        job,
        isAlreadyCommitted: () => !!getGenerationJob(job.jobId, false)?.materializedAt,
        finalize: () => {
          if (!markGenerationMaterialized(job.jobId)) throw new Error('Failed to mark generation materialized')
        },
      })
    } catch (error) {
      if (Number.isInteger(error?.httpStatus)) {
        throw new RevenantMaterializationError(error.httpStatus, error.message, {
          conflicts: error.conflicts,
          action: error.action,
          cancelled: error.cancelled,
        })
      }
      throw error
    }
  }

  function replyOwnsEveryConflict(job, error, recipe) {
    if (error?.status !== 409 || !Array.isArray(error.conflicts) || error.conflicts.length === 0) return false
    const ownedPaths = new Set(
      [job.chatId, recipe?.rerollSnapshot?.targetMessage?.chatId].filter(Boolean).map(id => `/message/${id}`),
    )
    return error.conflicts.every(path => ownedPaths.has(path))
  }

  async function drainEarlierCancelledGenerations(job) {
    let earlierJob = getEarlierRecoverableGenerationWorkflowJob(job.characterId, job.roomId, job.createdAt)
    while (earlierJob) {
      const earlierWorkflow = getGenerationWorkflow(earlierJob.workflowId)
      if (earlierWorkflow?.status !== 'cancelled') {
        throw new RevenantMaterializationError(409, `Earlier generation must materialize first: ${earlierJob.jobId}`)
      }
      await materializePartialJob(earlierWorkflow, earlierJob)
      if (!getGenerationJob(earlierJob.jobId, false)?.materializedAt) {
        throw new RevenantMaterializationError(409, `Earlier generation must materialize first: ${earlierJob.jobId}`)
      }
      earlierJob = getEarlierRecoverableGenerationWorkflowJob(job.characterId, job.roomId, job.createdAt)
    }
  }

  async function materialize(jobId, inputChat = undefined) {
    const job = getGenerationJob(jobId, false)
    if (!job) throw new RevenantMaterializationError(404, apiErrorMessage(codes.REVENANT_JOB_NOT_FOUND))
    if (job.materializedAt) return { success: true, alreadyMaterialized: true }
    if (!job.characterId || !job.roomId || !job.chatId) {
      throw new RevenantMaterializationError(400, 'Generation job has no chat target')
    }
    if (['queued', 'generating'].includes(job.status)) {
      throw new RevenantMaterializationError(409, 'Generation job is not complete')
    }
    // Cancelled workflows skip the postprocess queue, so a race can leave an older partial pending;
    // drain it before committing the newer response so room ordering progresses.
    await drainEarlierCancelledGenerations(job)
    const workflow = job.workflowId ? getGenerationWorkflow(job.workflowId, true, inputChat) : undefined
    const result = buildPostprocessedResult(job, workflow)
    if (!result) throw new RevenantMaterializationError(409, 'Server postprocess result is not ready')
    const { chat, message, mutationPatch } = result
    const commit = await commitGenerationResult({ job, workflow, chat, mutationPatch })
    if (commit.alreadyCommitted) return { success: true, alreadyMaterialized: true }
    return { success: true, message, chat: commit.chat }
  }

  async function buildReceivedChat(workflow, job) {
    const inputChat = getGenerationWorkflowInputChat(workflow.workflowId)
    const recipe = resolveRevenantPostprocessRecipe(workflow.context, inputChat)
    if (!recipe) throw new RevenantMaterializationError(409, 'Workflow has no durable input')
    let projection = job.projection
    const rawResponse = readGenerationJobRaw(job.jobId)
    if (
      rawResponse.length > 0 &&
      job.responseDecoder &&
      job.responseStatus >= 200 &&
      job.responseStatus < 300 &&
      !isGenerationProjectionCurrent(projection, rawResponse.length)
    ) {
      try {
        // Decode as a partial reply even if the job itself failed.
        const rebuilt = await projectGenerationJournal({ ...job, status: 'cancelled' }, rawResponse)
        projection = rebuilt.projection
        replaceGenerationJobEvents(job.jobId, rebuilt.events)
        setGenerationJobProjection(job.jobId, projection)
      } catch (error) {
        setGenerationJobProjectionError(job.jobId, String(error))
        throw new RevenantMaterializationError(409, 'Partial generation journal projection is not ready')
      }
    }
    const partial = String(projection?.content || '')
    const chat = partial.trim()
      ? applyGeneratedMessage(
          recipe.chat,
          recipe,
          { ...job, generationInfo: addSelectedMemoryTokens(workflow, job.generationInfo) },
          partial,
        )
      : structuredClone(inputChat)
    chat.isStreaming = false
    return chat
  }

  async function materializePartialJob(workflow, job) {
    // A failed trigger loses only its own changes, not the steps that completed before it.
    const postprocessed = workflow.status === 'failed' ? buildPostprocessedResult(job, workflow) : undefined
    const chat = postprocessed?.chat ?? (await buildReceivedChat(workflow, job))
    let commit
    try {
      commit = await commitGenerationResult({ job, workflow, chat, mutationPatch: postprocessed?.mutationPatch })
    } catch (error) {
      if (!replyOwnsEveryConflict(job, error, workflow.context?.postprocess)) throw error
      // The user edited the reroll target meanwhile. Acking keeps a later generation from resurrecting the partial.
      if (!markGenerationMaterialized(job.jobId)) throw new Error('Failed to discard superseded partial reply')
      await canonicalChatService.publishCurrent(job.characterId, job.roomId, 'generation-cancelled-discarded')
      return { success: true, discarded: true }
    }
    if (commit.alreadyCommitted) return { success: true, alreadyMaterialized: true }
    return {
      success: true,
      chat: commit.chat,
      message: commit.chat.message.find(item => item?.chatId === job.chatId),
    }
  }

  async function materializePartial(workflowId) {
    const workflow = getGenerationWorkflow(workflowId)
    if (!workflow) throw new RevenantMaterializationError(404, apiErrorMessage(codes.REVENANT_WORKFLOW_NOT_FOUND))
    if (!['cancelled', 'failed'].includes(workflow.status)) return { success: true }
    // Retries add jobs to the same workflow.
    const job = listGenerationWorkflowJobs(workflowId).findLast(
      candidate => candidate.jobType === 'model' && candidate.characterId && candidate.roomId && candidate.chatId,
    )
    if (!job) {
      await canonicalChatService.publishCurrent(workflow.characterId, workflow.roomId, 'generation-cancelled')
      return { success: true }
    }
    if (job.materializedAt) return { success: true, alreadyMaterialized: true }
    await drainEarlierCancelledGenerations(job)
    return materializePartialJob(workflow, job)
  }
  return { materialize, materializePartial }
}

export { createRevenantMaterializer, applyMutationPatch }
