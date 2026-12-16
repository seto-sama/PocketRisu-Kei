import { beforeEach, describe, expect, it, vi } from 'vitest'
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
    createChatGenerationSession,
    findGenerationTargetMessageIndex,
    isGenerationOwnedMessage,
    prepareChatReroll,
    restoreFailedReroll,
} from './chatGeneration'

beforeEach(() => vi.clearAllMocks())

describe('chat generation session', () => {
    it('owns workflow step updates and terminal handoff', async () => {
        const session = createChatGenerationSession({ characterId: 'character-1', roomId: 'room-1' })
        session.adopt('workflow-1')

        await session.setStep('model.main', 'running')
        await session.finish('cancelled')

        expect(mocks.updateStep).toHaveBeenCalledWith('workflow-1', 'model.main', 'running', undefined)
        expect(mocks.awaitCanonical).toHaveBeenCalledWith('character-1', 'room-1')
        expect(mocks.finish).toHaveBeenCalledWith('workflow-1', 'cancelled')
        expect(session.workflowId).toBeUndefined()
    })
})

describe('generation message ownership', () => {
    it('selects and locks only the generation-owned character response', () => {
        const messages = [
            { role: 'user', data: 'question' },
            { role: 'char', data: 'answer' },
            { role: 'user', data: 'comment', isComment: true },
        ] as any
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

    it('keeps recovery-owned messages locked independently of room activity', () => {
        expect(
            isGenerationOwnedMessage({
                message: { role: 'char', data: '', isRecovering: true } as any,
                messageIndex: 0,
                generationTargetIndex: -1,
                roomIsResponding: false,
            }),
        ).toBe(true)
    })

    it('ignores a stale recovery flag on non-target messages during active streaming', () => {
        expect(
            isGenerationOwnedMessage({
                message: { role: 'char', data: 'older', isRecovering: true } as any,
                messageIndex: 0,
                generationTargetIndex: 2,
                roomIsResponding: true,
            }),
        ).toBe(false)
        expect(
            isGenerationOwnedMessage({
                message: { role: 'char', data: 'streaming' } as any,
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

    it('retains a pending cancellation and promotes partial output exactly once', () => {
        const { chat, prepared } = startReroll()
        const cancelled = { abortRequested: true, workflowId: 'workflow' }
        restoreFailedReroll(chat, prepared, cancelled)
        expect(chat.message[1].chatId).toBe(prepared.messageChatId)
        chat.message[1].data = 'partial'
        restoreFailedReroll(chat, prepared, cancelled)
        restoreFailedReroll(chat, prepared, cancelled)
        expect(chat.message[1].swipes).toEqual(['old', 'answer', 'partial'])
        expect(chat.message[2].chatId).toBe('comment-1')
    })
})
