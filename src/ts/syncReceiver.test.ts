// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Chat } from './storage/chatTypes'
import { applyDelta } from '../../shared/guardedDelta.mjs'
import {
  discardPendingChatSaves,
  fetchChatFromServer,
  prepareGenerationCommit,
  saveChatToServer,
} from './storage/chatStorage'
import {
  beginChatGenerationProjection,
  discardAllChatGenerationProjections,
  discardAllChatWorkingCopies,
} from './storage/chatWorkingCopy'
import * as sync from './sync/databaseSync'
import { startSyncReceiver } from './syncReceiver.svelte'
import { inlayCompressionState } from './media/inlayCompression.svelte'

let chat: Chat
let etag: number
const bootstrapRevision = 12
const chatInvalidation = { type: 'database-invalidated', chats: [{ characterId: 'character', chatId: 'room' }] }
const reconcile = vi.spyOn(sync, 'reconcileServerDatabase')
const idleCompressionStatus = {
  running: false,
  current: 0,
  total: 0,
  compressed: 0,
  skipped: 0,
  totalSaved: 0,
  error: null,
}

vi.mock('./storage/client', () => ({
  forageStorage: {
    createAuth: async () => 'auth',
    getBootstrapRevision: () => bootstrapRevision,
    getEntityBootstrap: async () => ({
      initialized: true,
      entries: [{ target: { kind: 'character', id: 'character' }, value: { chaId: 'character', chats: [chat] } }],
    }),
    fetchChatState: async () => ({
      chat: structuredClone(chat),
      baseline: structuredClone(chat),
      etag: `etag-${etag}`,
    }),
    getChatEtag: () => `etag-${etag}`,
    patchChatContent: async (_characterId, _chatId, request) => {
      chat = applyDelta(chat, request.changes)
      return { etag: `etag-${++etag}` }
    },
  },
}))
vi.mock('./storage/database.svelte', () => ({
  isChatStub: () => false,
  getDatabase: () => ({ characters: [{ chaId: 'character', chats: [chat] }] }),
}))
vi.mock('./storage/nodeStorage', () => ({ getSyncClientId: () => 'client' }))
vi.mock('./bookmarks/bookmarkService.svelte', () => ({ refreshBookmarkCatalog: vi.fn() }))
vi.mock('./clipboard/keiClipboard.svelte', () => ({ refreshKeiClipboard: vi.fn() }))
vi.mock('./process/revenant/jobStatus', () => ({ finishRevenantWorkflowRequestStatuses: vi.fn() }))
vi.mock('./process/revenant/workflow', () => ({
  emitRevenantWorkflowSyncReady: vi.fn(),
  emitRevenantWorkflowUpdate: vi.fn(),
}))

let socket: MockWebSocket

class MockWebSocket {
  readyState = 1
  sent: unknown[] = []
  onopen: (() => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  onclose: (() => void) | null = null
  close() {}
  send(data: string) {
    this.sent.push(JSON.parse(data))
  }
  receive(data: unknown) {
    this.onmessage?.({ data: JSON.stringify(data) } as MessageEvent)
  }
}

beforeEach(async () => {
  vi.useFakeTimers()
  chat = {
    id: 'room',
    name: 'Room',
    note: '',
    localLore: [
      {
        key: 'saved lore',
        secondkey: '',
        insertorder: 1000,
        comment: '',
        content: 'before',
        mode: 'normal',
        alwaysActive: false,
        selective: false,
      },
    ],
    message: [{ chatId: 'message', role: 'user', data: 'hello' }],
  }
  etag = 0
  reconcile.mockClear()
  sync.registerSyncedDatabaseHandler(async (database, _, options) => {
    sync.reconcileHydratedChats(database, options.serverAppliedChats)
  })
  Object.assign(inlayCompressionState, idleCompressionStatus, { requesting: false })
  discardPendingChatSaves()
  discardAllChatGenerationProjections()
  discardAllChatWorkingCopies()
  vi.stubGlobal('fetch', async () => Response.json(idleCompressionStatus))
  const WebSocket = Object.assign(vi.fn(MockWebSocket), { OPEN: 1 })
  vi.stubGlobal('WebSocket', WebSocket)
  const stop = startSyncReceiver()
  await expect.poll(() => WebSocket).toHaveBeenCalledOnce()
  socket = WebSocket.mock.instances[0]
  return stop
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('tells the server whether this client is being looked at', () => {
  const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  socket.onopen!()
  hasFocus.mockReturnValue(false)
  window.dispatchEvent(new Event('blur'))
  expect(socket.sent).toEqual([
    { type: 'focus', focused: true },
    { type: 'focus', focused: false },
  ])
  hasFocus.mockRestore()
})

it('saves lorebook edits without reconciling, while external invalidations still reconcile', async () => {
  const live = await fetchChatFromServer('character', 'room')
  expect(live).not.toBeNull()
  const lore = live!.localLore[0]
  lore.content = 'after'
  await saveChatToServer('character', 'room', live!)
  expect(chat.localLore[0].content).toBe('after')
  await vi.runAllTimersAsync()
  expect(reconcile).not.toHaveBeenCalled()
  socket.receive(chatInvalidation)
  await vi.runAllTimersAsync()
  expect(reconcile).toHaveBeenCalledWith(new Set(['character\u0000room']), false, new Set(), {
    entities: [],
    reconnect: false,
  })
})

it.each(['workflow-failed', 'generation-cancelled-discarded'])('allows another generation after %s', async reason => {
  const live = await fetchChatFromServer('character', 'room')
  beginChatGenerationProjection('character', live, { messageChatId: 'response' })
  const afterSync = async (reason: string) => {
    socket.receive({ ...chatInvalidation, reason })
    await vi.runAllTimersAsync()
    return prepareGenerationCommit('character', live)
  }
  expect((await afterSync('generation-input')).projection).toBeDefined()
  expect((await afterSync(reason)).projection).toBeUndefined()
})

it('keeps a pushed compression status over an older status snapshot', async () => {
  let resolveStatus!: (response: Response) => void
  const statusFetch = vi.fn(
    () =>
      new Promise<Response>(resolve => {
        resolveStatus = resolve
      }),
  )
  vi.stubGlobal('fetch', statusFetch)
  socket.receive({ type: 'sync-ready', revision: bootstrapRevision })
  await expect.poll(() => statusFetch).toHaveBeenCalledWith('/api/assets/inlays/compression')
  socket.receive({
    type: 'inlay-compression-updated',
    ...idleCompressionStatus,
    running: true,
    current: 3,
    total: 8,
  })
  resolveStatus(Response.json(idleCompressionStatus))
  await vi.runAllTimersAsync()
  expect(inlayCompressionState).toMatchObject({ running: true, current: 3, total: 8 })
  socket.receive({
    type: 'inlay-compression-updated',
    ...idleCompressionStatus,
    current: 8,
    total: 8,
    compressed: 6,
  })
  expect(inlayCompressionState).toMatchObject({ running: false, compressed: 6 })
})

it.each([
  { serverRevision: 13, refresh: true },
  { serverRevision: 12, refresh: false },
])(
  'reconciles on reconnect only when bootstrap revision differs: $serverRevision',
  async ({ serverRevision, refresh }) => {
    socket.receive({ type: 'sync-ready', revision: serverRevision })
    await vi.runAllTimersAsync()
    expect(reconcile.mock.calls).toEqual(
      refresh ? [[new Set(), false, new Set(), { entities: undefined, reconnect: true }]] : [],
    )
  },
)

it('passes native entity invalidations through as a scoped refresh', async () => {
  const entities = [{ kind: 'character', id: 'character-2' }]
  socket.receive({ type: 'database-invalidated', entities })
  await vi.runAllTimersAsync()
  expect(reconcile).toHaveBeenCalledWith(new Set(), false, new Set(), {
    entities,
    reconnect: false,
  })
})

it.each([
  ['legacy coarse invalidation', false],
  ['explicit full reset request', true],
] as const)('%s requests a full entity bootstrap', async (kind, allChats) => {
  if (allChats) {
    window.dispatchEvent(new CustomEvent('risu-sync-refresh-requested', { detail: { allChats: true } }))
  } else {
    socket.receive({ type: 'database-invalidated' })
  }
  await vi.runAllTimersAsync()
  expect(reconcile).toHaveBeenCalledWith(new Set(), allChats, new Set(), {
    entities: undefined,
    reconnect: false,
  })
})
