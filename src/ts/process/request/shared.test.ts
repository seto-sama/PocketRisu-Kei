import type { RequestDataArgumentExtended } from './request'
import { afterEach, describe, expect, test, vi } from 'vitest'
import type { OpenAIChat } from '../index.svelte'
import { setChatPage } from 'src/ts/storage/chatSelection.svelte'

const { workflowState } = vi.hoisted(() => ({
  workflowState: { workflow: undefined as undefined | { workflowId: string } },
}))

// Stub database imports so this helper test avoids the database graph.
vi.mock('src/ts/storage/database.svelte', () => ({
  getDatabase: () => ({}),
}))
vi.mock('../revenant/workflow', () => ({
  getLocalRevenantWorkflow: () => workflowState.workflow,
  getRevenantWorkflowStepKey: (jobType: string) => (jobType === 'model' ? 'model.main' : `job.${jobType}`),
}))

import {
  buildGenerationRequest,
  getRequestStatusNavigationId,
  hasMessagePayload,
  removeEmptyChatMessages,
} from './shared'

afterEach(() => {
  workflowState.workflow = undefined
})

describe('chat message payload filtering', () => {
  test('removes only payload-less messages without mutating the input', () => {
    const messages: OpenAIChat[] = [
      { role: 'system', content: 'instructions' },
      { role: 'assistant', content: '' },
      { role: 'user', content: 'question' },
    ]
    expect(removeEmptyChatMessages(messages)).toEqual([
      { role: 'system', content: 'instructions' },
      { role: 'user', content: 'question' },
    ])
    expect(messages).toHaveLength(3)
  })

  test('keeps persisted tool-call markers for adapter expansion', () => {
    expect(
      hasMessagePayload({
        role: 'assistant',
        content: '<tool_call>persisted-id</tool_call>',
      }),
    ).toBe(true)
  })
})

describe('buildGenerationRequest', () => {
  test('targets the translated message more precisely than its room', () => {
    expect(
      getRequestStatusNavigationId({
        formated: [],
        bias: {},
        revenantRoomId: 'room-1',
        revenantOperationContext: {
          kind: 'translation',
          operationId: 'translation-1',
          cacheKey: 'cache-1',
          styleDecodes: [],
          replaceExisting: false,
          target: {
            kind: 'chat-message',
            messageChatId: 'message-1',
            messageIndex: 1,
            swipeId: 0,
          },
        },
      }),
    ).toBe('message-1')
  })

  function modelRequest(overrides: Partial<RequestDataArgumentExtended> = {}): RequestDataArgumentExtended {
    return {
      formated: [],
      bias: {},
      mode: 'model',
      currentChar: { chaId: 'character-1', chats: [{ id: 'room-1', message: [] }] },
      ...overrides,
    } as RequestDataArgumentExtended
  }

  test('keeps main generation ownership on the submitted room after navigation', () => {
    const currentChar = {
      chaId: 'character-navigation-test',
      chats: [
        { id: 'submitted-room', message: [{ role: 'char', data: 'old answer' }] },
        { id: 'visible-room', message: [{ role: 'char', data: 'other answer' }] },
      ],
    }
    setChatPage(currentChar, 1)
    const request = buildGenerationRequest({
      formated: [],
      bias: {},
      mode: 'model',
      chatId: 'message-1',
      currentChar,
      revenantRoomId: 'submitted-room',
    } as RequestDataArgumentExtended)
    expect(request?.job).toMatchObject({ characterId: 'character-navigation-test', roomId: 'submitted-room' })
  })

  test.each([
    {
      parentStepKey: 'trigger.output',
      actionId: 'trigger.0.provider.llm',
      stepKey: 'client-action:trigger.0.provider.llm',
    },
    {
      parentStepKey: 'model.dispatch',
      actionId: 'model.dispatch.plugin',
      stepKey: 'model.main',
      jobStepKey: 'model.main',
    },
  ])('links $actionId to $stepKey', ({ parentStepKey, actionId, stepKey, jobStepKey }) => {
    workflowState.workflow = { workflowId: 'workflow-1' }
    const request = buildGenerationRequest(
      modelRequest({
        chatId: jobStepKey ? 'message-1' : undefined,
        revenantClientAction: {
          workflowId: 'workflow-1',
          parentStepKey,
          actionId,
          executionId: 'action-execution-1',
          jobStepKey,
        },
      }),
    )
    if (jobStepKey) expect(request?.job.jobType).toBe('model')
    expect(request?.workflow).toEqual({
      workflowId: 'workflow-1',
      stepKey,
      executionId: 'action-execution-1',
      clientAction: { parentStepKey, actionId },
    })
  })
})
