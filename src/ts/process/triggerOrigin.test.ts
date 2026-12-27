import { beforeEach, expect, it, vi } from 'vitest'
import {
  beginChatGenerationProjection,
  endChatGenerationProjection,
  isChatWorkingCopyDirty,
} from '../storage/chatWorkingCopy'

const state = vi.hoisted(() => ({
  db: { characters: [] as { chaId: string; chats: { id: string; message: { data: string }[] }[] }[] },
  saved: [] as unknown[],
}))
vi.mock('../storage/database.svelte', () => ({
  getDatabase: () => state.db,
  normalizeChat: (chat: unknown) => chat,
}))
vi.mock('../storage/databaseSave.svelte', () => ({
  requestImmediateSave: async (options: unknown) => {
    state.saved.push(options)
  },
}))

import { commitTriggerChat, saveTriggerChat } from './triggerOrigin'

beforeEach(() => {
  state.saved = []
})

it('finds a reordered origin chat and queues its save independently of the visible chat', async () => {
  state.db.characters = [
    {
      chaId: 'origin',
      chats: [
        { id: 'other', message: [{ data: 'untouched' }] },
        { id: 'chat', message: [{ data: 'before' }] },
      ],
    },
  ]
  const target = { characterId: 'origin', chatId: 'chat' }
  await expect(commitTriggerChat(target, { id: 'chat', message: [{ data: 'after' }] } as never)).resolves.toBe(true)
  expect(state.db.characters[0].chats.map(chat => chat.message[0].data)).toEqual(['untouched', 'after'])
  expect(isChatWorkingCopyDirty('origin', 'chat')).toBe(true)
  expect(state.saved).toEqual([{ characterIds: ['origin'], chatTargets: [target] }])
})

it('does not restore a deleted trigger target or save over a different chat', async () => {
  state.db.characters = [{ chaId: 'origin', chats: [{ id: 'other', message: [] }] }]
  await expect(commitTriggerChat({ characterId: 'origin', chatId: 'deleted' }, { message: [] } as never)).resolves.toBe(
    false,
  )
  expect(state.db.characters[0].chats).toEqual([{ id: 'other', message: [] }])
  expect(state.saved).toEqual([])
})

it('preserves messages sent while a recovered trigger was finishing', async () => {
  const original = { chatId: 'first', data: 'scene' }
  const progress = { chatId: 'progress', data: 'working' }
  const later = { chatId: 'later', data: 'new message' }
  const base = { id: 'chat', message: [original, progress] }
  const result = { ...original, data: 'completed' }
  state.db.characters = [{ chaId: 'origin', chats: [{ ...base, message: [...base.message, later] }] }]

  await commitTriggerChat(
    { characterId: 'origin', chatId: 'chat' },
    { id: 'chat', message: [result] } as never,
    base as never,
  )

  expect(state.db.characters[0].chats[0].message).toEqual([result, later])
})

it('saves a streaming chat only while its preview can be told apart from edits', async () => {
  const chat = { id: 'streaming', message: [], isStreaming: true }
  state.db.characters = [{ chaId: 'origin', chats: [chat] }]
  const target = { characterId: 'origin', chatId: 'streaming' }
  await saveTriggerChat(target)
  expect(isChatWorkingCopyDirty('origin', 'streaming')).toBe(false)
  expect(state.saved).toEqual([])

  beginChatGenerationProjection('origin', chat as never, { messageChatId: 'reply' })
  await saveTriggerChat(target)
  endChatGenerationProjection('origin', 'streaming')
  expect(isChatWorkingCopyDirty('origin', 'streaming')).toBe(true)
  expect(state.saved).toEqual([{ characterIds: ['origin'], chatTargets: [target] }])
})
