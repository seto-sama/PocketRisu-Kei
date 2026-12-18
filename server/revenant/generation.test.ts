import { describe, expect, it } from 'vitest'
import { decodeJournalChunk } from '../../src/ts/process/revenant/transport/protocol'
import { notifyRevenantJournalWaiters, streamRevenantJournal, sendRevenantJournalEvent } from './generationStream.js'
import {
  isRevenantWorkflowClientActionJobAllowed,
  normalizeRevenantDispatchPolicy,
  normalizeRevenantHypaExecutionRecipe,
  normalizeRevenantOperationContext,
  normalizeRevenantWorkflowContext,
  normalizeRevenantWorkflowPlan,
  normalizeRevenantWorkflowDependency,
  resolveRevenantWorkflowRequestBody,
} from './generation.js'
import { buildEchoRequest } from '../../src/ts/preset/runtime/echo'
import type { ModelPreset } from '../../src/ts/preset/types'

describe('revenant delegated provider job validation', () => {
  it('allows a claimed API v3 main dispatch only on model.main', () => {
    const input = {
      parentStepKey: 'model.dispatch',
      actionId: 'model.dispatch.plugin',
      jobType: 'model',
      workflowStepKey: 'model.main',
      action: { actionId: 'model.dispatch.plugin', kind: 'provider.main' },
    }
    expect(isRevenantWorkflowClientActionJobAllowed(input)).toBe(true)
    expect(
      isRevenantWorkflowClientActionJobAllowed({
        ...input,
        workflowStepKey: 'client-action:model.dispatch.plugin',
      }),
    ).toBe(false)
    expect(
      isRevenantWorkflowClientActionJobAllowed({
        ...input,
        parentStepKey: 'trigger.output',
      }),
    ).toBe(false)
  })
})

describe('revenant durable dispatch validation', () => {
  const operation = {
    kind: 'hypav3-summary',
    operationId: 'operation-1',
    batchId: 'batch-1',
    characterId: 'character-1',
    roomId: 'room-1',
    chatMemos: ['message-1'],
  }

  it('derives a server-owned dispatch group from a validated Hypa batch', () => {
    const normalizedOperation = normalizeRevenantOperationContext('memory', operation)
    expect(
      normalizeRevenantOperationContext('memory', {
        ...operation,
        chatMemos: [null, 'message-1'],
      }),
    ).toMatchObject({ chatMemos: [null, 'message-1'] })
    expect(
      normalizeRevenantDispatchPolicy(
        {
          maxConcurrent: 3,
        },
        normalizedOperation,
        'workflow-1',
      ),
    ).toEqual({
      dispatchGroup: 'workflow-1:hypa:batch-1',
      maxConcurrent: 3,
    })
  })

  it('rejects unsafe batches and impossible limits', () => {
    expect(
      normalizeRevenantOperationContext('memory', {
        ...operation,
        batchId: '../unsafe',
      }),
    ).toBeUndefined()
    expect(
      normalizeRevenantDispatchPolicy(
        {
          maxConcurrent: 3,
        },
        { kind: 'translation' },
        'workflow-1',
      ),
    ).toBeUndefined()
  })
})

describe('revenant workflow-dependent main dispatch', () => {
  const placeholder = '__RISU_REVENANT_HYPA_123e4567-e89b__'
  const dependency = { kind: 'hypav3-selection', placeholder }

  it('accepts only workflow-linked model dependencies', () => {
    expect(normalizeRevenantWorkflowDependency(dependency, 'model', 'workflow-1')).toEqual(dependency)
    expect(normalizeRevenantWorkflowDependency(dependency, 'memory', 'workflow-1')).toBeUndefined()
    expect(normalizeRevenantWorkflowDependency(dependency, 'model')).toBeUndefined()
    expect(
      normalizeRevenantWorkflowDependency(
        {
          ...dependency,
          placeholder: '../unsafe',
        },
        'model',
        'workflow-1',
      ),
    ).toBeUndefined()
  })

  it.each(['http', 'echo'])('replaces the deferred Hypa prompt in a %s provider request', backend => {
    const messages = [
      { role: 'system', content: `prefix ${placeholder} suffix` },
      { role: 'user', content: 'hello' },
    ]
    const request =
      backend === 'echo'
        ? buildEchoRequest(
            {
              name: 'Echo',
              profileSnapshot: { schema: [] },
              userValues: { echoMessage: 'Echo reply' },
            } as unknown as ModelPreset,
            false,
            messages,
          )
        : { messages }
    const body = Buffer.from(JSON.stringify(request))
    const resolved = resolveRevenantWorkflowRequestBody(body, dependency, {
      kind: 'hypav3-selection',
      status: 'completed',
      result: {
        chatSequence: [
          {
            chat: {
              role: 'system',
              content: 'selected memory',
              memo: 'supaMemory',
            },
          },
        ],
      },
    })
    const resolvedRequest = JSON.parse(Buffer.from(resolved).toString('utf8'))
    expect(resolvedRequest.messages).toEqual([
      { role: 'system', content: 'prefix selected memory suffix' },
      { role: 'user', content: 'hello' },
    ])
    if (backend === 'echo') expect(resolvedRequest.message).toBe('Echo reply')
  })

  it('rejects dispatch before completion or without the exact placeholder', () => {
    const body = Buffer.from(JSON.stringify({ messages: [] }))
    expect(() =>
      resolveRevenantWorkflowRequestBody(body, dependency, {
        kind: 'hypav3-selection',
        status: 'running',
      }),
    ).toThrow('not complete')
    expect(() =>
      resolveRevenantWorkflowRequestBody(body, dependency, {
        kind: 'hypav3-selection',
        status: 'completed',
        result: {
          chatSequence: [
            {
              chat: { content: 'memory', memo: 'supaMemory' },
            },
          ],
        },
      }),
    ).toThrow('no HypaV3 placeholder')
  })
})

class FakeSocket {
  readonly OPEN = 1
  readyState = 1
  journalRecoverySubscriber = false
  messages: any[] = []
  send(value: string | Uint8Array, callback?: (error?: Error) => void): void {
    this.messages.push(
      typeof value === 'string'
        ? JSON.parse(value)
        : {
            type: 'chunk',
            ...decodeJournalChunk(value),
          },
    )
    callback?.()
  }
}

describe('revenant journal stream', () => {
  const job = {
    id: 'job-1',
    workflowId: 'workflow-1',
    responseStatus: 200,
    responseHeaders: { 'content-type': 'text/event-stream' },
    rawBytes: 6,
    done: true,
    terminalEvent: { type: 'done' },
  }

  it('sends headers, the requested byte suffix, and terminal state', async () => {
    const socket = new FakeSocket()
    const journal = Buffer.from('abcdef')
    await streamRevenantJournal(socket, job, 3, 'journal', {
      async readChunk(_workflowId, _jobId, offset) {
        return { offset, bytes: journal.subarray(offset) }
      },
    })
    expect(socket.messages.map(message => message.type)).toEqual(['upstream_headers', 'chunk', 'done'])
    expect(Buffer.from(socket.messages[1].bytes).toString()).toBe('def')
  })

  it('turns an errored partial journal into a clean recovery tail', () => {
    const socket = new FakeSocket()
    socket.journalRecoverySubscriber = true
    sendRevenantJournalEvent(socket, job, { type: 'error', message: 'lost' })
    expect(socket.messages[0]).toMatchObject({ type: 'done', partial: true })
  })

  it('tails bytes appended after the socket reaches EOF', async () => {
    const socket = new FakeSocket()
    const liveJob = {
      ...job,
      rawBytes: 0,
      done: false,
      journalWaiters: [],
    }
    let journal = Buffer.alloc(0)
    const streaming = streamRevenantJournal(socket, liveJob, 0, 'journal', {
      async readChunk(_workflowId, _jobId, offset) {
        return { offset, bytes: journal.subarray(offset) }
      },
    })
    await expect.poll(() => liveJob.journalWaiters).not.toHaveLength(0)
    journal = Buffer.from('later')
    liveJob.rawBytes = journal.length
    notifyRevenantJournalWaiters(liveJob)
    await expect.poll(() => socket.messages.some(message => message.type === 'chunk')).toBe(true)
    liveJob.done = true
    notifyRevenantJournalWaiters(liveJob)
    await streaming
    const chunk = socket.messages.find(message => message.type === 'chunk')
    expect(Buffer.from(chunk.bytes).toString()).toBe('later')
    expect(socket.messages.at(-1)?.type).toBe('done')
  })
})

describe('revenant workflow validation', () => {
  const workflowContext = {
    schemaVersion: 1,
    kind: 'chat-generation',
    inputCommit: {
      schemaVersion: 1,
      baseEtag: 'revision',
      metadata: { id: 'room-1' },
      changes: [],
    },
    postprocess: {
      schemaVersion: 1,
      messageChatId: 'message-1',
      providerBackend: 'http',
      modelPreset: {},
      auxProviders: {
        otherAx: { backend: 'plugin', modelPreset: { id: 'aux-preset' } },
      },
      character: { chaId: 'character-1' },
      chatPatch: [{ op: 'remove', path: '/message/0' }],
      database: {},
      modules: [],
      moduleRegexScripts: [],
      moduleTriggers: [],
    },
  }

  it('requires a revision and rejects client-supplied chat snapshots', () => {
    const validate = (inputCommit: unknown) =>
      normalizeRevenantWorkflowContext({ ...workflowContext, inputCommit }, 'character-1', 'room-1')
    const chat = { id: 'room-1', message: [] }
    const commit = workflowContext.inputCommit
    expect(validate({ chat, changes: [] })).toBeUndefined()
    expect(validate({ ...commit, chat })).toBeUndefined()
    expect(validate({ ...commit, baseEtag: '' })).toBeUndefined()
  })

  it('normalizes an ordered checkpoint plan', () => {
    expect(
      normalizeRevenantWorkflowPlan([
        {
          key: 'input.commit',
          kind: 'input.chat.commit',
          recoveryPolicy: 'resume',
          status: 'completed',
        },
        {
          key: 'lua.llm:run-1:0',
          kind: 'lua.llm',
          recoveryPolicy: 'replay_output',
          metadata: { callIndex: 0 },
        },
      ]),
    ).toEqual([
      {
        key: 'input.commit',
        kind: 'input.chat.commit',
        recoveryPolicy: 'resume',
        status: 'completed',
        order: 0,
      },
      {
        key: 'lua.llm:run-1:0',
        kind: 'lua.llm',
        recoveryPolicy: 'replay_output',
        status: 'pending',
        metadata: { callIndex: 0 },
        order: 1,
      },
    ])
  })

  it('accepts remote Hypa recipes and rejects browser-local embedding models', () => {
    const recipe = {
      schemaVersion: 1,
      batchId: 'batch-1',
      expectedOperationIds: ['operation-1'],
      summaryProvider: { profileSnapshot: {} },
      summaryDispatch: { maxConcurrent: 1 },
      summaryRequests: [
        {
          operationId: 'operation-1',
          purpose: 'memory',
          chatMemos: [null, 'memo-1'],
          prompt: [{ role: 'user', content: 'summarize' }],
        },
      ],
      embedding: { model: 'openai3small', apiKey: 'secret' },
      tokenizer: { tokenizer: 'tik', chatAdditionalTokens: 3, useName: 'name' },
      settings: {
        recentMemoryRatio: 0.4,
        similarMemoryRatio: 0.4,
        queryChatCount: 3,
        summaryChunkSeparator: '\\n\\n',
      },
      memory: { summaries: [] },
      chats: [{ role: 'user', content: 'hello' }],
      startIdx: 0,
      currentTokens: 100,
      maxContextTokens: 1000,
      availableMemoryTokens: 200,
      memoryTokens: 250,
      shouldReserveMemoryTokens: true,
      randomSeed: 'seed',
    }
    expect(normalizeRevenantHypaExecutionRecipe(recipe)).toEqual(recipe)
    expect(normalizeRevenantHypaExecutionRecipe({ ...recipe, summaryRequests: undefined })).toBeUndefined()
    expect(
      normalizeRevenantHypaExecutionRecipe({ ...recipe, expectedOperationIds: [], summaryRequests: [] }),
    ).toMatchObject({ summaryRequests: [] })
    expect(normalizeRevenantHypaExecutionRecipe({ ...recipe, summaryRequests: [] })).toBeUndefined()
    expect(normalizeRevenantHypaExecutionRecipe({ ...recipe, summaryDispatch: { maxConcurrent: 40 } })).toBeUndefined()
    expect(
      normalizeRevenantHypaExecutionRecipe({
        ...recipe,
        embedding: { model: 'MiniLM', apiKey: '' },
      }),
    ).toBeUndefined()
    expect(
      normalizeRevenantHypaExecutionRecipe({ ...recipe, tokenizer: { ...recipe.tokenizer, tokenizer: 'gpt4' } }),
    ).toMatchObject({
      tokenizer: { tokenizer: 'gpt4' },
    })
    expect(normalizeRevenantHypaExecutionRecipe({ ...recipe, tokenizer: undefined })).toBeUndefined()
  })
})
