// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import type { character, Chat } from '../../../storage/database.svelte'
import { DBState } from '../../../stores.svelte'
import { discardAllChatGenerationProjections, resolveChatGenerationCanonical } from '../../../storage/chatWorkingCopy'
import { listRecoverableGenerations } from '../transport/client'
import { subscribeRecoverableGeneration } from '../transport/stream'
import { recoverRevenantGenerationsForChat } from './chatRecovery.svelte'

vi.mock('../../memory/hypav3', () => ({}))
vi.mock('../../scriptings', () => ({}))
vi.mock('../auxiliary', () => ({ listRecoverableAuxiliaryGenerations: async () => [] }))
vi.mock('../workflow/clientActions.svelte', () => ({}))
vi.mock('../workflow/imageWorkflow', () => ({}))
vi.mock('../workflow/workflow', () => ({
    getActiveRevenantWorkflow: async () => null,
    getRevenantWorkflow: async () => ({ status: 'active' }),
}))
vi.mock('../transport/client', () => ({
    listRecoverableGenerations: vi.fn(),
    isRevenantGenerationLocallyObserved: () => false,
}))
vi.mock('../transport/stream', () => ({ subscribeRecoverableGeneration: vi.fn() }))

afterEach(() => {
    vi.useRealTimers()
    discardAllChatGenerationProjections()
})

it('keeps the live reply through postprocessing and ignores late data after canonical sync', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const job = {
        jobId: 'job',
        workflowId: 'workflow',
        characterId: 'character',
        roomId: 'room',
        chatId: 'reply',
        createdAt: 1,
        updatedAt: 2,
    }
    vi.mocked(listRecoverableGenerations)
        .mockResolvedValueOnce([{ ...job, status: 'generating' }])
        .mockResolvedValueOnce([{ ...job, status: 'generated' }])
        .mockResolvedValueOnce([{ ...job, status: 'generated' }])
        .mockResolvedValueOnce([])
    const unsubscribe = vi.fn()
    vi.mocked(subscribeRecoverableGeneration).mockReturnValue(unsubscribe)
    DBState.db = {
        characters: [
            {
                chaId: job.characterId,
                chats: [{ id: job.roomId, message: [{ role: 'char', chatId: job.chatId, data: 'Partial' }] }],
            } as character,
        ],
    } as typeof DBState.db
    const owner = DBState.db.characters[0]
    const chat = owner.chats[0]
    const recover = () => recoverRevenantGenerationsForChat(owner, chat)
    await recover()
    const [, stream] = vi.mocked(subscribeRecoverableGeneration).mock.calls[0]
    stream.onContent('Complete response')
    await recover()
    expect(unsubscribe).toHaveBeenCalledOnce()
    vi.setSystemTime(Date.now() + 2000)
    await recover()
    expect(chat.message[0].recoveryDisplayData).toBe('Complete response')
    await recover()
    expect(chat.message[0].recoveryDisplayData).toBe('Complete response')
    expect(chat.message[0].data).toBe('Partial')

    const final = { role: 'char' as const, chatId: 'reply', data: 'Complete response with controls' }
    const canonical = { id: chat.id, message: [final] } as Chat
    owner.chats[0] = resolveChatGenerationCanonical(owner.chaId, chat, canonical)
    stream.onContent('Late replay')
    expect(owner.chats[0].message).toEqual([final])
})
