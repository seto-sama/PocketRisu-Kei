// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest'
import type { Chat, Database } from '../storage/database.svelte'
import { applyDelta, DeltaConflictError } from '../../../shared/guardedDelta.mjs'

const state = vi.hoisted(() => ({
  database: { characters: [] } as object,
  fetchChatState: vi.fn(),
  getEntityBootstrap: vi.fn(),
  syncedDatabase: vi.fn(),
}))
vi.mock('../storage/database.svelte', () => ({ getDatabase: () => state.database, isChatStub: () => false }))
vi.mock('../storage/client', () => ({
  forageStorage: { getEntityBootstrap: state.getEntityBootstrap, fetchChatState: state.fetchChatState },
}))

import { reconcileHydratedChats, reconcileServerDatabase, registerSyncedDatabaseHandler } from './databaseSync'
import { fetchChatFromServer, getFetchedChatState } from '../storage/chatStorage'
import {
  acknowledgeChatCommit,
  createChatCommitSnapshot,
  discardAllChatWorkingCopies,
  discardAllChatGenerationProjections,
  markChatWorkingCopyDirty,
  pruneChatServerStates,
  adoptChatServerState,
} from '../storage/chatWorkingCopy'
const chat = (): Chat => ({
  id: 'room',
  name: 'Room',
  note: '',
  localLore: [],
  message: [{ chatId: 'message', role: 'user', data: 'original' }],
})
const database = (body: Chat) => ({ characters: [{ chaId: 'character', chats: [body] }] }) as Database

beforeEach(() => {
  discardAllChatWorkingCopies()
  discardAllChatGenerationProjections()
  pruneChatServerStates([])
  state.fetchChatState.mockReset()
  state.getEntityBootstrap.mockReset()
  state.syncedDatabase.mockReset()
  registerSyncedDatabaseHandler(state.syncedDatabase)
})

it('preserves pending edits and their original conflict guards when installing a fetched body', async () => {
  const base = chat()
  const sync = { revision: 1, epoch: 'session' }
  adoptChatServerState('character', base, 'base', sync)
  const remote = structuredClone(base)
  remote.message[0].role = 'char'
  remote.message.push({ chatId: 'image', role: 'char', data: 'new image' })
  const live = structuredClone(base)
  live.message[0].data = 'edited after fetch'
  state.database = database(live)
  markChatWorkingCopyDirty('character', 'room', 'base')
  state.fetchChatState.mockResolvedValueOnce({
    chat: remote,
    baseline: structuredClone(remote),
    etag: 'remote',
    sync: { ...sync, revision: 2 },
  })
  const fetched = await fetchChatFromServer('character', 'room')
  expect(state.fetchChatState.mock.calls[0][2]).toMatchObject({ chat: base, sync })
  const incoming = database(fetched)
  reconcileHydratedChats(incoming, [{ characterId: 'character', chatId: 'room', read: getFetchedChatState(fetched) }])
  const merged = incoming.characters[0].chats[0]
  expect(merged.message).toEqual([live.message[0], remote.message[1]])
  expect(() => applyDelta(remote, createChatCommitSnapshot('character', merged).changes)).toThrow(DeltaConflictError)
})

it('keeps a newer acknowledged save when an older fetched body arrives', async () => {
  const base = chat()
  const sync = { revision: 1, epoch: 'session' }
  adoptChatServerState('character', base, 'base', sync)
  state.fetchChatState.mockResolvedValueOnce({ chat: base, baseline: structuredClone(base), etag: 'base', sync })
  const fetched = await fetchChatFromServer('character', 'room')
  const read = getFetchedChatState(fetched)
  const live = { ...base, note: 'saved while fetching' }
  state.database = database(live)
  markChatWorkingCopyDirty('character', 'room', 'base')
  acknowledgeChatCommit(createChatCommitSnapshot('character', live), 'saved')
  const refresh = vi.fn()
  window.addEventListener('risu-sync-refresh-requested', refresh)
  try {
    const incoming = database(fetched)
    reconcileHydratedChats(incoming, [{ characterId: 'character', chatId: 'room', read, terminalCanonical: true }])
    expect(incoming.characters[0].chats[0].note).toBe('saved while fetching')
    expect(refresh).toHaveBeenCalledOnce()
    expect(refresh.mock.calls[0][0].detail.terminalCanonical).toBe(true)
    state.fetchChatState.mockResolvedValueOnce({ chat: live, baseline: structuredClone(live), etag: 'saved' })
    await fetchChatFromServer('character', 'room')
    expect(state.fetchChatState.mock.calls[1][2].sync).toBeUndefined()
  } finally {
    window.removeEventListener('risu-sync-refresh-requested', refresh)
  }
})

it('preserves live settings when a scoped entity read is merged into the sync database', async () => {
  state.database = {
    theme: 'live-theme',
    maxContext: 24576,
    characters: [{ chaId: 'character', chats: [] }],
  }
  const target = { kind: 'character', id: 'character' }
  state.getEntityBootstrap.mockResolvedValueOnce({
    initialized: true,
    entries: [
      {
        target,
        value: { chaId: 'character', name: 'server character', chats: [] },
      },
    ],
    etag: 'partial-etag',
    revision: 7,
  })
  await reconcileServerDatabase(new Set(), false, new Set(), { entities: [target] })
  expect(state.getEntityBootstrap).toHaveBeenCalledWith([target])
  expect(state.syncedDatabase).toHaveBeenCalledOnce()
  const [merged] = state.syncedDatabase.mock.calls[0]
  expect(merged).toMatchObject({
    theme: 'live-theme',
    maxContext: 24576,
    characters: [{ chaId: 'character', name: 'server character', chats: [] }],
  })
})

it('turns a chat-only invalidation into a character-scoped entity read', async () => {
  state.database = { characters: [{ chaId: 'character', chats: [] }] }
  state.getEntityBootstrap.mockResolvedValueOnce({
    initialized: true,
    entries: [
      {
        target: { kind: 'character', id: 'character' },
        value: { chaId: 'character', chats: [] },
      },
    ],
    etag: 'chat-etag',
    revision: 8,
  })
  await reconcileServerDatabase(new Set(['character\u0000room']), false, new Set(), { entities: [] })
  expect(state.getEntityBootstrap).toHaveBeenCalledWith([{ kind: 'character', id: 'character' }])
  expect(state.syncedDatabase).toHaveBeenCalledOnce()
})

it.each([true, false])('only fetches changed chat bodies already in use (placeholder %s)', async placeholder => {
  const stub = { id: 'room', name: 'Updated', _stub: true }
  state.database = database(placeholder ? { ...chat(), _placeholder: true, message: [] } : chat())
  state.getEntityBootstrap.mockResolvedValueOnce({
    initialized: true,
    entries: [{ target: { kind: 'character', id: 'character' }, value: { chaId: 'character', chats: [stub] } }],
  })
  state.fetchChatState.mockResolvedValueOnce({
    chat: { ...chat(), note: 'updated' },
    baseline: { ...chat(), note: 'updated' },
  })
  await reconcileServerDatabase(new Set(['character\u0000room']), false, new Set(), { entities: [] })
  expect(state.fetchChatState).toHaveBeenCalledTimes(placeholder ? 0 : 1)
  const installed = state.syncedDatabase.mock.calls[0][0].characters[0].chats[0]
  expect(installed).toMatchObject(placeholder ? { name: 'Updated', _placeholder: true } : { note: 'updated' })
})
