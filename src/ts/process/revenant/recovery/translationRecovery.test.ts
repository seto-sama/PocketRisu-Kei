import { describe, expect, it, vi } from 'vitest'
import { revenantTranslationTargetsMatch } from '../auxiliary'
import { prepareRevenantTranslationRequest } from './translationRecovery'
import type { RevenantChatMessageTranslationTarget } from '../types'

vi.mock('../transport/stream', () => ({ subscribeRecoverableGeneration: vi.fn() }))

const target: RevenantChatMessageTranslationTarget = {
  kind: 'chat-message',
  messageChatId: 'message-1',
  messageIndex: 12,
  swipeId: 2,
}

describe('revenant translation targets', () => {
  it('keeps an isolated cache key without changing the text sent for translation', () => {
    const request = prepareRevenantTranslationRequest('hello', false, null, 'dialog-cache-key')
    expect(request.cacheKey).toBe('dialog-cache-key')
    expect(request.requestText).toBe('hello')
    expect(request.operationContext.cacheKey).toBe('dialog-cache-key')
  })

  it('follows a message id when its index moves', () => {
    expect(
      revenantTranslationTargetsMatch(target, {
        ...target,
        messageIndex: 20,
      }),
    ).toBe(true)
  })

  it('does not attach a result to a different swipe', () => {
    expect(
      revenantTranslationTargetsMatch(target, {
        ...target,
        swipeId: 3,
      }),
    ).toBe(false)
  })
})
