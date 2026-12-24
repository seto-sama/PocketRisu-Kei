import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Message } from '../../storage/chatTypes'
import { makeTestChat } from '../../storage/__testChat'
import { beginGenerationMessageProjection } from './recovery/chatGenerationTarget'

const mocks = vi.hoisted(() => ({
  awaitCanonical: vi.fn(),
  endProjection: vi.fn(),
  finish: vi.fn(async () => {}),
  updateStep: vi.fn(async () => {}),
}))

vi.mock('../../storage/chatWorkingCopy', () => ({
  awaitChatGenerationCanonical: mocks.awaitCanonical,
  endChatGenerationProjection: mocks.endProjection,
}))
vi.mock('./workflow', () => ({
  finishRevenantWorkflow: mocks.finish,
  updateRevenantWorkflowStep: mocks.updateStep,
}))

import {
  findGenerationTargetMessageIndex,
  isGenerationOwnedMessage,
  prepareChatReroll,
  restoreFailedReroll,
} from './chatGeneration'

beforeEach(() => vi.clearAllMocks())

describe('generation message ownership', () => {
  it('selects and locks only the generation-owned character response', () => {
    const messages: Message[] = [
      { role: 'user', data: 'question' },
      { role: 'char', data: 'answer' },
      { role: 'user', data: 'comment', isComment: true },
    ]
    const targetIndex = findGenerationTargetMessageIndex(messages)
    expect(targetIndex).toBe(1)
    expect(
      isGenerationOwnedMessage({
        message: messages[1],
        messageIndex: 1,
        generationTargetIndex: targetIndex,
        roomIsResponding: true,
      }),
    ).toBe(true)
    expect(
      isGenerationOwnedMessage({
        message: messages[0],
        messageIndex: 0,
        generationTargetIndex: targetIndex,
        roomIsResponding: true,
      }),
    ).toBe(false)
  })

  it('ignores a stale recovery flag on non-target messages during active streaming', () => {
    expect(
      isGenerationOwnedMessage({
        message: { role: 'char', data: 'older', isRecovering: true },
        messageIndex: 0,
        generationTargetIndex: 2,
        roomIsResponding: true,
      }),
    ).toBe(false)
    expect(
      isGenerationOwnedMessage({
        message: { role: 'char', data: 'streaming' },
        messageIndex: 2,
        generationTargetIndex: 2,
        roomIsResponding: true,
      }),
    ).toBe(true)
  })
})

describe('chat reroll preparation', () => {
  function startReroll() {
    const chat = makeTestChat({
      message: [
        { role: 'user', data: 'question', chatId: 'user-1' },
        { role: 'char', data: 'answer', chatId: 'answer-1', swipes: ['old', 'answer'] },
        { role: 'user', data: 'comment', chatId: 'comment-1', isComment: true },
      ],
    })
    const prepared = prepareChatReroll(chat)!
    beginGenerationMessageProjection(chat, { characterId: 'character', ...prepared })
    return { chat, prepared }
  }

  it('restores the original branch only while this reroll is visible', () => {
    const { chat, prepared } = startReroll()
    expect(chat.message[1].swipes).toEqual(['old', 'answer', ''])
    chat.message[0].data = 'edited'
    restoreFailedReroll(chat, prepared, { abortRequested: false })
    expect(chat.message.map(item => item.data)).toEqual(['edited', 'answer', 'comment'])
    chat.message[1] = { role: 'char', data: 'synced', chatId: 'remote' }
    restoreFailedReroll(chat, prepared, { abortRequested: false })
    expect(chat.message[1].data).toBe('synced')
  })

  it('retains a pending cancellation', () => {
    const { chat, prepared } = startReroll()
    restoreFailedReroll(chat, prepared, { abortRequested: true, workflowId: 'workflow' })
    expect(chat.message[1].chatId).toBe(prepared.messageChatId)
  })

  it.each([true, false])('promotes partial output exactly once (cancelled=%s)', abortRequested => {
    const { chat, prepared } = startReroll()
    const stopped = { abortRequested, workflowId: 'workflow' }
    chat.message[1].data = 'partial'
    restoreFailedReroll(chat, prepared, stopped)
    restoreFailedReroll(chat, prepared, stopped)
    expect(chat.message[1].swipes).toEqual(['old', 'answer', 'partial'])
    expect(chat.message[2].chatId).toBe('comment-1')
  })
})
