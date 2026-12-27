// @vitest-environment happy-dom
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTestChat } from './storage/__testChat'
import type { SyncedDatabaseOptions } from './sync/databaseSync'
import type { character, Chat, Database } from './storage/database.svelte'
import { createPersistedChatCopy, requestImmediateSave, saveDb } from './globalApi.svelte'
import type { EntityPatch } from './storage/nodeStorage'

const mocks = vi.hoisted(() => {
  const database = {
    characters: [
      {
        chaId: 'character-1',
        chats: [{ id: 'chat-1', message: [], name: 'Chat' }],
      },
    ],
    botPresets: [{ id: 'preset-1', name: 'Preset' }],
    activePromptPresetId: 'preset-1',
    modules: [],
    plugins: [],
    pluginCustomStorage: {},
    hypaV3Presets: [{ settings: {} }],
    hypaV3PresetId: 0,
  }
  const dbState = { db: structuredClone(database) as Database & Record<string, unknown> }
  const patchEntities = vi.fn(async (_patch: EntityPatch) => ({ success: true, etag: 'etag-1', revision: 1 }))
  const fetchChatFromServer = vi.fn(async (_characterId: string, id: string) => ({ id, message: [] }))
  const markBootstrapApplied = vi.fn()
  const fetchBookmarkCompatibility = vi.fn()
  const fetchBookmarkCatalog = vi.fn()
  const dirtyChats: { characterId: string; chatId: string }[] = []
  const savedChatSnapshots: Chat[] = []
  const saveChatToServer = vi.fn(async (_characterId: string, _chatId: string, chat: Chat) => {
    savedChatSnapshots.push(structuredClone(chat))
  })
  return {
    database,
    dbState,
    patchEntities,
    fetchChatFromServer,
    saveChatToServer,
    savedChatSnapshots,
    dirtyChats,
    markBootstrapApplied,
    fetchBookmarkCompatibility,
    fetchBookmarkCatalog,
    saveLoopReady: false,
    syncHandler: null as ((data: object, etag: string | null, options?: SyncedDatabaseOptions) => Promise<void>) | null,
  }
})

vi.mock('./stores.svelte', () => ({
  DBState: mocks.dbState,
  uiState: { loaded: false, chatDeselected: false, botMakerMode: false },
  LoadingStatusState: { text: '' },
  selIdState: { selId: 0 },
  invalidateChatRoom() {},
  selectCharacter() {},
  bodyIntercepterStore: { set() {} },
  claimLoadingOverlay: () => '',
  dismissClaimedLoadingOverlay() {},
}))

vi.mock('./storage/database.svelte', () => ({
  getDatabase: () => mocks.dbState.db,
  setDatabase: (database: typeof mocks.dbState.db) => {
    mocks.dbState.db = database
  },
  getCurrentCharacter: () => mocks.dbState.db.characters[0],
  pocketKeiVer: 'test',
  loadTogglesFromChat() {},
}))

vi.mock('./storage/client', () => ({
  forageStorage: {
    getDbRevision: () => 0,
    setDbEtag() {},
    markBootstrapApplied: mocks.markBootstrapApplied,
    patchEntities: mocks.patchEntities,
    fetchBookmarkCompatibility: mocks.fetchBookmarkCompatibility,
    fetchBookmarkCatalog: mocks.fetchBookmarkCatalog,
  },
}))

vi.mock('./storage/chatSelection.svelte', () => ({ getChatPage: () => 0, setChatPage() {} }))
vi.mock('./storage/chatStorage', () => ({
  discardPendingChatSaves() {},
  saveChatToServer: mocks.saveChatToServer,
  convertStubsToPlaceholders: (chats: unknown[]) => chats,
  fetchChatFromServer: mocks.fetchChatFromServer,
  getChatServerEtag: () => undefined,
  isHydrating: () => false,
  ensureChatHydrated: async () => {},
  setChatServerEtag() {},
  mergeHydratedChatWithMetadata: (_local: unknown, remote: unknown) => remote,
}))
vi.mock('./storage/chatWorkingCopy', () => ({
  discardAllChatWorkingCopies() {},
  discardAllChatGenerationProjections() {},
  consumeChatSyncApplied: () => false,
  listDirtyChatWorkingCopies: () => mocks.dirtyChats,
  markChatWorkingCopyDirty() {},
  markChatSyncApplied() {},
  observeChatGenerationProjection: () => 'unchanged',
  pruneChatServerStates() {},
  rebaseChatWorkingCopy() {},
}))
vi.mock('./storage/nodeStorage', () => ({
  ConflictError: class ConflictError extends Error {},
  getSyncClientId: () => 'test-client',
}))
vi.mock('./sync/databaseSync', () => ({
  registerSyncedDatabaseHandler(handler: typeof mocks.syncHandler) {
    mocks.syncHandler = handler
  },
  reconcileHydratedChats() {},
}))
vi.mock('./util', () => ({
  checkNullish: (value: unknown) => value === null || value === undefined,
  sleep: () => {
    mocks.saveLoopReady = true
    return new Promise<void>(() => {})
  },
}))
vi.mock('./gui/animation', () => ({ updateAnimationDurationMultiplier() {} }))
vi.mock('./gui/colorscheme', () => ({ updateColorScheme() {}, updateTextThemeAndCSS() {} }))
vi.mock('./gui/guisize', () => ({ updateGuisize() {} }))
vi.mock('./gui/deepTouch.svelte', () => ({ deepTouch() {} }))
vi.mock('./process/revenant/transport', () => ({ configureRevenantGenerationClient() {} }))

describe('saveDb immediate saves', () => {
  let startupError: unknown
  let revision = 0

  beforeAll(async () => {
    void saveDb().catch(error => {
      startupError = error
    })
    await vi.waitFor(() => {
      if (startupError) throw startupError
      expect(mocks.saveLoopReady).toBe(true)
    })
  })

  beforeEach(async () => {
    revision++
    mocks.patchEntities.mockReset().mockImplementation(async () => ({
      success: true,
      etag: `etag-${++revision}`,
      revision,
    }))
    mocks.fetchChatFromServer.mockReset().mockImplementation(async (_characterId, id) => ({ id, message: [] }))
    mocks.saveChatToServer.mockReset().mockImplementation(async (_characterId, _id, chat) => {
      mocks.savedChatSnapshots.push(structuredClone(chat))
    })
    mocks.savedChatSnapshots.length = 0
    mocks.fetchBookmarkCatalog.mockReset().mockResolvedValue({ revision: 0, entries: [] })
    mocks.fetchBookmarkCompatibility.mockReset()
    mocks.dirtyChats.length = 0
    await mocks.syncHandler!(structuredClone(mocks.database), 'initial', {
      authoritativeChatReset: true,
      revision,
    })
    mocks.markBootstrapApplied.mockClear()
  })

  it('copies server bookmarks into independent chats and drops references beyond a branch cut', async () => {
    const character = mocks.dbState.db.characters[0]
    const source = character.chats[0]
    source.message = [
      { chatId: 'one', role: 'user', data: 'First' },
      { chatId: 'two', role: 'char', data: 'Second' },
    ]
    mocks.fetchBookmarkCompatibility.mockResolvedValue({
      entries: [
        {
          chatId: source.id,
          data: {
            bookmarks: ['one', 'two'],
            bookmarkNames: { one: 'Saved' },
            bookmarkTagIds: { one: ['tag'] },
          },
        },
      ],
    })
    for (const type of ['Copy', 'Branch'] as const) {
      const copy = await createPersistedChatCopy(
        character,
        source,
        type,
        type === 'Branch'
          ? chat => {
              chat.message = chat.message.slice(0, 1)
            }
          : undefined,
      )
      const saved = mocks.savedChatSnapshots.find(chat => chat.id === copy.id)
      expect(saved.bookmarks).toEqual(saved.message.map(message => message.chatId))
      expect(saved.message).toHaveLength(type === 'Copy' ? 2 : 1)
      expect(saved.bookmarkNames).toEqual({ [copy.message[0].chatId]: 'Saved' })
      expect(saved.bookmarkTagIds).toEqual({ [copy.message[0].chatId]: ['tag'] })
      expect(saved.message[0].chatId).not.toBe('one')
      expect(copy).not.toHaveProperty('bookmarks')
    }
    expect(source.message.map(message => message.chatId)).toEqual(['one', 'two'])
    expect(source).not.toHaveProperty('bookmarks')
  })

  it('branches with later summaries only while every orphan is preserved', async () => {
    const character = mocks.dbState.db.characters[0]
    const source = character.chats[0]
    source.message = ['one', 'two'].map(chatId => ({ chatId, role: 'user', data: chatId }))
    const summary = (text: string, memo: string) => ({ text, chatMemos: [memo], isImportant: false })
    source.hypaV3Data = { summaries: [summary('orphan', 'gone'), summary('earlier', 'one'), summary('later', 'two')] }
    mocks.fetchBookmarkCompatibility.mockResolvedValue({ entries: [] })
    const branch = async (preserveOrphanedMemory: boolean, preserveOnlyEarlierMemory: boolean) => {
      Object.assign(mocks.dbState.db.hypaV3Presets[0].settings, { preserveOrphanedMemory, preserveOnlyEarlierMemory })
      const copy = await createPersistedChatCopy(character, source, 'Branch', chat => {
        chat.message = chat.message.slice(0, 1)
      })
      return copy.hypaV3Data.summaries.map(summary => summary.text)
    }
    expect(await branch(true, false)).toEqual(['orphan', 'earlier', 'later'])
    expect(await branch(true, true)).toEqual(['orphan', 'earlier'])
    expect(await branch(false, false)).toEqual(['orphan', 'earlier'])
  })

  it('persists a chat edit submitted by an immediate save while another is in flight', async () => {
    mocks.dbState.db.characters[0].name = 'metadata edit before save'
    let finishFirstWrite: (() => void) | undefined
    mocks.patchEntities.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finishFirstWrite = () => {
            resolve({ success: true, etag: `etag-${++revision}`, revision })
          }
        }),
    )
    const firstSave = requestImmediateSave({
      characterIds: ['character-1'],
      chatTargets: [{ characterId: 'character-1', chatId: 'chat-1' }],
      requireSuccess: true,
    })
    await vi.waitFor(() => {
      if (startupError) throw startupError
      expect(finishFirstWrite).toBeTypeOf('function')
    })
    mocks.dbState.db.characters[0].chats[0].message.push({ role: 'user', data: 'edited while saving' })
    const secondSave = requestImmediateSave({
      characterIds: ['character-1'],
      chatTargets: [{ characterId: 'character-1', chatId: 'chat-1' }],
      requireSuccess: true,
    })
    finishFirstWrite!()
    await Promise.all([firstSave, secondSave])
    expect(mocks.savedChatSnapshots[0].message).toEqual([])
    expect(mocks.savedChatSnapshots.at(-1)?.message).toEqual([{ role: 'user', data: 'edited while saving' }])
  }, 3000)

  it('creates imported metadata before its chat body and retries a partial failure without recreating the parent', async () => {
    const events: string[] = []
    const imported = {
      chaId: 'imported-character',
      name: 'Imported',
      chats: [
        {
          id: 'imported-chat',
          name: 'Imported chat',
          message: [{ chatId: 'imported-message', data: 'synthetic import' }],
        },
      ],
    }
    mocks.dbState.db.characters.push(imported as character)
    mocks.patchEntities.mockImplementationOnce(async () => {
      events.push('metadata')
      return { success: true, etag: 'imported', revision: ++revision }
    })
    mocks.fetchChatFromServer.mockImplementationOnce(async (_characterId, id) => {
      events.push('baseline')
      return { id, message: [] }
    })
    mocks.saveChatToServer.mockImplementationOnce(async () => {
      events.push('body failed')
      throw new Error('synthetic interrupted body save')
    })
    const options = {
      characterIds: [imported.chaId],
      chatTargets: [{ characterId: imported.chaId, chatId: imported.chats[0].id }],
      requireSuccess: true,
    }
    await expect(requestImmediateSave(options)).rejects.toThrow()
    expect(events).toEqual(['metadata', 'baseline', 'body failed'])
    await requestImmediateSave(options)
    expect(mocks.patchEntities).toHaveBeenCalledTimes(1)
    expect(mocks.savedChatSnapshots.at(-1)?.message).toEqual(imported.chats[0].message)
  })

  it('persists edits to a dirty inactive chat without changing the selected chat', async () => {
    const character = mocks.dbState.db.characters[0]
    const inactive = makeTestChat({ id: 'inactive-chat', name: 'Inactive' })
    character.chats.push(inactive)
    await requestImmediateSave({ characterIds: [character.chaId], requireSuccess: true })
    mocks.patchEntities.mockClear()
    mocks.savedChatSnapshots.length = 0
    inactive.message.push({ chatId: 'inactive-message', role: 'user', data: 'inactive edit' })
    mocks.dirtyChats.push({ characterId: character.chaId, chatId: inactive.id })
    await requestImmediateSave({ forceFullWrite: true, requireSuccess: true })
    expect(mocks.savedChatSnapshots.at(-1)).toMatchObject({ id: inactive.id, message: inactive.message })
    expect(mocks.patchEntities).not.toHaveBeenCalled()
  })

  it('skips the entity write when accepted metadata is unchanged', async () => {
    await requestImmediateSave({
      characterIds: ['character-1'],
      chatTargets: [{ characterId: 'character-1', chatId: 'chat-1' }],
      requireSuccess: true,
    })
    expect(mocks.patchEntities).not.toHaveBeenCalled()
    expect(mocks.saveChatToServer).toHaveBeenCalledTimes(1)
  }, 3000)

  it('includes untracked metadata and plugin edits in an explicit full write', async () => {
    mocks.dbState.db.exportSetting = { enabled: true }
    mocks.dbState.db.plugins = [{ name: 'untracked-plugin', enabled: true }] as Database['plugins']
    mocks.dbState.db.pluginCustomStorage = { 'untracked-plugin': { value: 'exported' } }
    await requestImmediateSave({ forceFullWrite: true, requireSuccess: true })
    expect(mocks.patchEntities).toHaveBeenCalledOnce()
    const [{ operations }] = mocks.patchEntities.mock.calls[0]
    expect(operations.map(({ target }) => target)).toEqual(
      expect.arrayContaining([
        { kind: 'settings' },
        { kind: 'collection', field: 'plugins' },
        { kind: 'plugin-storage' },
      ]),
    )
  })

  it('merges partial entity reads without reverting acknowledged settings or pending unrelated edits', async () => {
    const { EntityBaseline } = await import('./storage/entityBaseline')
    mocks.dbState.db.acknowledgedSetting = 'saved'
    await requestImmediateSave({ forceFullWrite: true, requireSuccess: true })
    const baseline = new EntityBaseline()
    await baseline.init(mocks.dbState.db)
    const remote = baseline.getBaselineView()
    const character = { ...remote.characters[0], name: 'remote character name' }
    remote.characters[0] = character
    remote.acknowledgedSetting = 'stale response setting'
    mocks.dbState.db.pendingSetting = 'not saved yet'
    await mocks.syncHandler!(remote, 'remote-etag', {
      revision: ++revision,
      entityEntries: [{ target: { kind: 'character', id: character.chaId }, value: character }],
    })
    expect(mocks.dbState.db).toMatchObject({ acknowledgedSetting: 'saved', pendingSetting: 'not saved yet' })
    expect(mocks.dbState.db.characters[0].name).toBe('remote character name')
    expect(mocks.markBootstrapApplied).not.toHaveBeenCalled()
  })

  it('advances the reconnect baseline only for accepted complete snapshots and rejects stale values', async () => {
    const current = { ...structuredClone(mocks.dbState.db), acknowledgedSetting: 'newest server value' }
    await mocks.syncHandler!(current, 'complete', { revision: ++revision })
    expect(mocks.markBootstrapApplied).toHaveBeenCalledWith(revision)
    mocks.markBootstrapApplied.mockClear()
    const stale = { ...structuredClone(current), acknowledgedSetting: 'older server value' }
    const refresh = vi.fn()
    window.addEventListener('risu-sync-refresh-requested', refresh)
    try {
      await mocks.syncHandler!(stale, 'old-etag', { revision: revision - 1 })
      expect(mocks.dbState.db.acknowledgedSetting).toBe('newest server value')
      expect(mocks.markBootstrapApplied).not.toHaveBeenCalled()
      expect(refresh).toHaveBeenCalledOnce()
    } finally {
      window.removeEventListener('risu-sync-refresh-requested', refresh)
    }
  })
})
