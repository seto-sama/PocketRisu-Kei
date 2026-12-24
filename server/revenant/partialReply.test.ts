// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { computeChatEtag, createCanonicalChatService } from '../chatStore.js'
import { createGenerationWorkflowService } from './generationWorkflowService.js'
import { createRevenantMaterializer } from './materializer.js'
import * as repo from './persistence/repository.js'
import { CHAT_SNAPSHOT_STEPS } from './postprocessSteps.js'
import { createRevenantPostprocessWorker } from './postprocessWorker.js'

const question = { role: 'user', data: 'question', chatId: 'question' }

function harness(id: string, moduleTriggers: object[] = []) {
  const input = { id, message: [question], scriptstate: { $mood: 'calm' } }
  let current: any = structuredClone(input)
  repo.createGenerationWorkflow({
    workflowId: id,
    characterId: 'character',
    roomId: id,
    context: {
      kind: 'chat-generation',
      postprocess: {
        chatPatch: [],
        messageChatId: 'reply',
        character: { chaId: 'character' },
        database: {},
        modules: [],
        moduleTriggers,
      },
    },
    inputChat: input,
    plan: ['model.main', ...CHAT_SNAPSHOT_STEPS].map((key, order) => ({
      key,
      order,
      kind: key,
      recoveryPolicy: 'resume',
      status: 'pending',
    })),
  })
  const publishChatCommitted = vi.fn()
  const canonicalChatService = createCanonicalChatService({
    queueStorageOperation: (operation: () => Promise<any>) => operation(),
    loadChat: async () => ({ chat: structuredClone(current), etag: computeChatEtag(current) }),
    getGenerationWorkflowInputChat: repo.getGenerationWorkflowInputChat,
    persistChat: async ({ chat }: any) => {
      current = chat
      return { chat, etag: computeChatEtag(chat) }
    },
    publishChatCommitted,
  })
  const materializer = createRevenantMaterializer({ repository: repo, canonicalChatService })
  const service = createGenerationWorkflowService({
    ...repo,
    generationRuntimeJobs: new Map(),
    markGenerationJobDone: vi.fn(),
    materializePartialWorkflow: materializer.materializePartial,
    publishCanonicalWorkflowChat: () => canonicalChatService.publishCurrent('character', id, 'workflow-failed'),
  })
  return {
    service,
    publishChatCommitted,
    worker: createRevenantPostprocessWorker({
      repository: repo,
      materializeGeneration: materializer.materialize,
      terminateWorkflow: service.terminateWorkflow,
      logger: { error: vi.fn() },
    }),
    chat: () => current,
    edit: (changes: object) => {
      current = { ...current, ...changes }
    },
    attempt(jobId: string, status: string, content = '') {
      repo.createGenerationJob({
        jobId,
        chatId: 'reply',
        jobType: 'model',
        characterId: 'character',
        roomId: id,
        workflowId: id,
        workflowStepKey: 'model.main',
        stepExecutionId: id,
      })
      if (content) repo.setGenerationJobProjection(jobId, { schemaVersion: 1, source: 'server', content })
      repo.finishGenerationJob(jobId, status, 'finished')
    },
  }
}

it.each(['failed', 'cancelled'] as const)('keeps the partial reply of the last attempt when %s', async status => {
  const h = harness(status)
  h.attempt(`${status}-rejected`, 'failed')
  h.attempt(`${status}-interrupted`, 'failed', 'partial')
  await h.service.terminateWorkflow(status, status)
  await h.service.terminateWorkflow(status, status)
  expect(h.chat().message).toMatchObject([question, { role: 'char', data: 'partial', chatId: 'reply' }])
  expect(h.publishChatCommitted).toHaveBeenCalledOnce()
  expect(repo.getGenerationWorkflow(status)!.status).toBe(status)
  expect(repo.getGenerationWorkflowInputChat(status)).toBeUndefined()
})

it.each([
  ['calm', 'happy'],
  ['edited', 'edited'],
])('keeps the steps before a failed output trigger (variable now %s)', async (mood, expected) => {
  const id = `trigger-${mood}`
  const code = `
    listenEdit("editOutput", function(id, data)
      setChatVar(id, "mood", "happy")
      setChatVar(id, "score", "1")
      return data .. " edited"
    end)
    function onOutput(id)
      setChatVar(id, "broken", "1")
      error("trigger exploded")
    end
  `
  const h = harness(id, [{ type: 'output', conditions: [], effect: [{ type: 'triggerlua', code }] }])
  h.attempt(id, 'generated', 'reply')
  h.edit({ scriptstate: { $mood: mood } })
  await h.worker.pump()
  expect(h.chat().message).toMatchObject([question, { role: 'char', data: 'reply edited', chatId: 'reply' }])
  expect(h.chat().scriptstate).toEqual({ $mood: expected, $score: '1' })
  const workflow = repo.getGenerationWorkflow(id)!
  expect(workflow.status).toBe('failed')
  expect(workflow.steps!.find(step => step.key === 'trigger.output')).toMatchObject({
    status: 'failed',
    metadata: { error: expect.stringContaining('trigger exploded') },
  })
  expect(h.publishChatCommitted).toHaveBeenCalledOnce()
})
