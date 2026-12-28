// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import type { character, Chat } from '../../../storage/database.svelte'
import { DBState } from '../../../stores.svelte'
import {
  discardAllChatGenerationProjections,
  isChatGenerationProjectionActive,
  resolveChatGenerationCanonical,
} from '../../../storage/chatWorkingCopy'
import { listRecoverableGenerations } from '../transport/client'
import { subscribeRecoverableGeneration } from '../transport/stream'
import type { RecoverableGenerationJob } from '../types'
import { finishRevenantWorkflow } from '../workflow/workflow'
import { recoverRevenantGenerationsForChat } from './chatRecovery.svelte'
import { FAILED_JOB_RETRY_GRACE_MS } from './chatRecoveryPolicy'

vi.mock('../../memory/hypav3Recovery', () => ({}))
vi.mock('../../scriptings', () => ({}))
vi.mock('../auxiliary', () => ({ listRecoverableAuxiliaryGenerations: async () => [] }))
vi.mock('../workflow/clientActions.svelte', () => ({}))
vi.mock('../workflow/imageWorkflow', () => ({}))
vi.mock('../workflow/workflow', () => ({
  getActiveRevenantWorkflow: async () => null,
  getRevenantWorkflow: async () => ({ status: 'active' }),
  finishRevenantWorkflow: vi.fn(),
}))
vi.mock('../transport/client', () => ({
  listRecoverableGenerations: vi.fn(),
  isRevenantGenerationLocallyObserved: () => false,
}))
vi.mock('../transport/stream', () => ({ subscribeRecoverableGeneration: vi.fn() }))

afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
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

it.each(['failed', 'failed_partial'] as const)(
  'ends the workflow of a %s job once a retry is unlikely',
  async status => {
    vi.useFakeTimers()
    const job = {
      jobId: status,
      workflowId: 'workflow',
      characterId: 'character',
      roomId: 'room',
      chatId: 'reply',
      status,
      createdAt: 1,
      completedAt: Date.now(),
    } as RecoverableGenerationJob
    vi.mocked(listRecoverableGenerations).mockResolvedValue([job])
    const owner = {
      chaId: job.characterId,
      chats: [{ id: job.roomId, message: [{ role: 'user', data: 'Hello' }] }],
    } as character
    await recoverRevenantGenerationsForChat(owner, owner.chats[0])
    await vi.advanceTimersByTimeAsync(FAILED_JOB_RETRY_GRACE_MS - 1)
    expect(finishRevenantWorkflow).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(FAILED_JOB_RETRY_GRACE_MS)
    expect(finishRevenantWorkflow).toHaveBeenCalledExactlyOnceWith('workflow', 'failed')
    expect(isChatGenerationProjectionActive('character', 'room')).toBe(false)
    expect(owner.chats[0].message).toHaveLength(1)
  },
)
