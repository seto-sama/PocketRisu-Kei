import { chatKey } from '../../../shared/chatShape.mjs'
import { clearUndoHistory } from '../undo'
import { getChatPage } from './chatSelection.svelte'
import { sleep } from '../util'
import { tick, untrack } from 'svelte'
import { setDatabase, type Database, getDatabase } from './database.svelte'
import { DBState, selIdState, selectCharacter } from '../stores.svelte'
import { alertError } from '../alert.svelte'
import { EntityBaseline, saveFieldKeys, type SaveChanges } from './entityBaseline'
import { databaseToEntities, diffEntities, entitiesToDatabase, mergeEntityEntries } from '../../../shared/entities.mjs'
import type { EntityPatch, PatchItemResult } from './nodeStorage'
import {
  discardPendingChatSaves,
  fetchChatFromServer,
  getChatServerEtag,
  isHydrating,
  saveChatToServer,
  unloadInactiveChat,
  convertStubsToPlaceholders,
  setChatServerEtag,
  mergeHydratedChatWithMetadata,
} from './chatStorage'
import {
  type ChatWorkingCopyTarget,
  acknowledgeProjectionOnlyChatConflict,
  discardAllChatWorkingCopies,
  discardAllChatGenerationProjections,
  consumeChatSyncApplied,
  listDirtyChatWorkingCopies,
  markChatWorkingCopyDirty,
  markChatSyncApplied,
  observeChatGenerationProjection,
  rebaseChatWorkingCopy,
  pruneChatServerStates,
} from './chatWorkingCopy'
import { reconcilePendingChanges } from './patchRebase'
import { chooseEntitySaveConflict } from './saveConflict.svelte'
import { DeltaSave } from './deltaSave'
import { isClientWritableCharacterField, visitClientWritableRootValues } from './persistenceShape'
import { forageStorage } from './client'
import { registerSyncedDatabaseHandler, reconcileHydratedChats, type SyncedDatabaseOptions } from '../sync/databaseSync'
import { ConflictError, getSyncClientId } from './nodeStorage'
import {
  ChatSaveError,
  SaveConflictError,
  SaveRetryPolicy,
  isCancelledSaveConflict,
  type SaveAttemptResult,
} from './storageRequest'
import { updateAnimationDurationMultiplier } from '../gui/animation'
import { updateColorScheme, updateTextThemeAndCSS } from '../gui/colorscheme'
import { updateGuisize } from '../gui/guisize'
import { deepTouch } from '../gui/deepTouch.svelte'

export const saving = $state({
  state: false,
})
interface ImmediateSaveOptions {
  requireSuccess?: boolean
  characterIds?: string[]
  chatTargets?: { characterId: string; chatId: string }[]
}

let requestImmediateSaveImpl: (options?: ImmediateSaveOptions) => Promise<void> | void = () => {}
let entitySyncBaseline: Database | null = null

export function requestImmediateSave(options?: ImmediateSaveOptions) {
  return requestImmediateSaveImpl(options)
}

export function setEntitySyncBaseline(data: Database | null) {
  entitySyncBaseline = data ? (structuredClone(data) as Database) : null
}

export async function saveDb(onReady?: () => Promise<void>) {
  let changed = false
  let syncApplying = false
  let saveInFlight: Promise<void> | null = null
  let cancelPendingSave = () => {}
  const knownChatIdsByCharacter = new Map<string, Set<string>>(
    (getDatabase()?.characters ?? [])
      .filter(character => character?.chaId)
      .map(character => [character.chaId, new Set((character.chats ?? []).map(chat => chat?.id).filter(Boolean))]),
  )
  const metadataKeys = ['root', ...Object.values(saveFieldKeys)] as const
  function emptyChanges(): SaveChanges {
    return {
      character: [],
      chat: [],
      root: false,
      botPreset: false,
      modules: false,
      plugins: false,
      pluginCustomStorage: false,
    }
  }
  let changeTracker = emptyChanges()
  let patcher = new EntityBaseline()
  let acceptedEntityBaseline: Database | null = null
  function acceptPatcherBaseline() {
    acceptedEntityBaseline = patcher.getBaselineView()
  }
  let acceptedEntityRevision = forageStorage.getDbRevision()
  type EntitySaveSnapshot = { base: Database; local: Database }
  async function readEntityWorkingCopy(base: Database) {
    const currentPatcher = new EntityBaseline()
    await currentPatcher.init(base)
    await currentPatcher.set(getDatabase())
    return currentPatcher.getBaselineView()
  }
  const entityDeltaSave = new DeltaSave<EntitySaveSnapshot, PatchItemResult, EntityPatch>(
    async (request, snapshot) => {
      while (true) {
        const result = await forageStorage.patchEntities(request)
        if (result.success) return result
        const error = new ConflictError('Database fields changed concurrently', result.etag ?? '', result.conflictCode)
        if (!result.conflict) throw error
        const latest = await forageStorage.getBootstrapDatabase<Database>()
        if (!latest.database) throw error
        snapshot.local = await readEntityWorkingCopy(snapshot.base)
        const resolved = await chooseEntitySaveConflict(snapshot.base, snapshot.local, latest.database)
        const pendingChanges = structuredClone(changeTracker)
        const runtime = reconcilePendingChanges(
          snapshot.local,
          JSON.parse(JSON.stringify(getDatabase())),
          resolved,
        ).mergedValue
        syncApplying = true
        try {
          await replaceRuntimeDatabase(runtime)
        } finally {
          syncApplying = false
        }
        requeueTrackedChanges(pendingChanges)
        snapshot.base = latest.database
        snapshot.local = resolved
        request.operations = diffEntities(databaseToEntities(snapshot.base), databaseToEntities(resolved))
        if (request.operations.length === 0) return { success: true, etag: latest.etag, revision: latest.revision }
      }
    },
    async (snapshot, result) => {
      await patcher.init(snapshot.local)
      acceptPatcherBaseline()
      if (result.revision !== undefined) acceptedEntityRevision = result.revision
    },
  )
  await patcher.init(entitySyncBaseline ?? getDatabase())
  acceptPatcherBaseline()
  entitySyncBaseline = null

  async function resetPatcherToAcceptedBaseline() {
    patcher = new EntityBaseline()
    await patcher.init(acceptedEntityBaseline)
  }

  function hasMetadataChanges(changes: SaveChanges) {
    return changes.character.length > 0 || metadataKeys.some(key => changes[key])
  }

  function hasTrackedChanges(changes: SaveChanges) {
    return changes.chat.length > 0 || hasMetadataChanges(changes)
  }

  function takeTrackedChanges() {
    const pending = changeTracker
    changeTracker = emptyChanges()
    return pending
  }

  // Install fetched/rebased state without its reactive effects counting as local save intent.
  async function replaceRuntimeDatabase(
    data: Database,
    serverAppliedTargets: SyncedDatabaseOptions['serverAppliedChats'] = [],
  ) {
    changed = false
    cancelPendingSave()
    changeTracker = emptyChanges()
    const previousIndex = selIdState.selId
    const previousCharacterId = getDatabase()?.characters?.[previousIndex]?.chaId
    setDatabase(data)
    if (previousCharacterId) {
      const nextIndex = data.characters.findIndex(character => character?.chaId === previousCharacterId)
      selectCharacter(nextIndex)
    }
    for (const target of serverAppliedTargets ?? []) {
      const character = DBState.db.characters?.find(item => item?.chaId === target.characterId)
      const chat = character?.chats?.find(item => item?.id === target.chatId)
      if (chat && !chat._placeholder) markChatSyncApplied(chat)
    }
    pruneChatServerStates(
      DBState.db.characters.flatMap(character =>
        character.chats
          .filter(chat => chat?.id && !chat._placeholder)
          .map(chat => ({ characterId: character.chaId, chatId: chat.id })),
      ),
    )
    await tick()
    changeTracker = emptyChanges()
    cancelPendingSave()
  }

  async function flushServerDbKeepalive() {
    try {
      fetch('/api/database/flush', {
        method: 'POST',
        keepalive: true,
        credentials: 'same-origin',
        headers: {
          'x-sync-client-id': getSyncClientId(),
        },
      }).catch(() => {})
    } catch {}
  }
  $effect.root(() => {
    let knownCharacterIds = new Set<string>(
      (getDatabase()?.characters ?? []).map(character => character?.chaId).filter(Boolean),
    )
    let didInitRootEffect = false
    let didInitGeneralEffect = false
    let trackedActiveChatKey = ''
    const recentChats = new Map<string, ChatWorkingCopyTarget>()
    const recentChatLimit = 3
    const debounceTime = 500
    let saveTimeout: ReturnType<typeof setTimeout> | null = null

    function saveTimeoutExecute() {
      if (syncApplying) return
      cancelPendingSave()
      saveTimeout = setTimeout(() => {
        changed = true
      }, debounceTime)
    }
    cancelPendingSave = () => {
      if (saveTimeout) {
        clearTimeout(saveTimeout)
        saveTimeout = null
      }
    }

    function flushImmediate() {
      if (syncApplying) return
      cancelPendingSave()
      changed = true
      void triggerSave()
      void flushServerDbKeepalive()
    }
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushImmediate()
    })
    window.addEventListener('pagehide', flushImmediate)
    $effect(() => {
      for (const key in DBState.db) {
        if (key !== 'characters' && !Object.hasOwn(saveFieldKeys, key)) {
          visitClientWritableRootValues(key, DBState.db[key], deepTouch)
        }
      }
      if (!didInitRootEffect) {
        didInitRootEffect = true
        return
      }
      changeTracker.root = true
      saveTimeoutExecute()
    })
    for (const [field, key] of Object.entries(saveFieldKeys)) {
      let initialized = false
      $effect(() => {
        if (field === 'botPresets') void DBState.db.activePromptPresetId
        try {
          deepTouch(DBState.db[field])
        } catch (error) {
          console.warn(`[Save] deepTouch(${field}) failed:`, error)
          return
        }
        if (!initialized) {
          initialized = true
          return
        }
        changeTracker[key] = true
        saveTimeoutExecute()
      })
    }
    $effect(() => {
      const currentCharacterIds = (DBState?.db?.characters ?? []).map(character => character?.chaId).filter(Boolean)
      deepTouch(currentCharacterIds)
      const currentCharacterIdSet = new Set<string>(currentCharacterIds)
      for (const previousCharacterId of knownCharacterIds) {
        if (!currentCharacterIdSet.has(previousCharacterId)) {
          changeTracker.character = [
            previousCharacterId,
            ...changeTracker.character.filter(v => v !== previousCharacterId),
          ]
        }
      }
      knownCharacterIds = currentCharacterIdSet
      const activeCharacter = DBState?.db?.characters?.[selIdState.selId]
      if (activeCharacter) {
        for (const key in activeCharacter) {
          // Chat bodies use their own save queue.
          if (key !== 'chats' && isClientWritableCharacterField(key)) deepTouch(activeCharacter[key])
        }
        deepTouch(
          activeCharacter.chats.map(c => ({
            id: c.id,
            name: c.name,
            lastDate: c.lastDate,
            folderId: c.folderId,
          })),
        )
        if (changeTracker.character[0] !== activeCharacter.chaId) changeTracker.character.unshift(activeCharacter.chaId)
        if (!syncApplying) {
          const knownChatIds = knownChatIdsByCharacter.get(activeCharacter.chaId) ?? new Set<string>()
          for (const chat of activeCharacter.chats ?? []) {
            if (chat?.id && !chat._placeholder && !knownChatIds.has(chat.id)) {
              markChatWorkingCopyDirty(
                activeCharacter.chaId,
                chat.id,
                getChatServerEtag(activeCharacter.chaId, chat.id),
              )
            }
          }
        }
      }
      if (!didInitGeneralEffect) {
        didInitGeneralEffect = true
        changeTracker.character = []
        changeTracker.chat = []
        return
      }
      saveTimeoutExecute()
    })
    $effect(() => {
      const activeChar = DBState?.db?.characters?.[selIdState.selId]
      const activeChat = activeChar?.chats?.[getChatPage(activeChar)]
      if (activeChat) deepTouch(activeChat)
      const activeChaId = activeChar?.chaId ?? ''
      const activeChatId = activeChat?.id ?? ''
      const activeKey = activeChaId && activeChatId ? chatKey(activeChaId, activeChatId) : ''
      if (!activeKey) {
        trackedActiveChatKey = ''
        return
      }
      if (syncApplying) return

      // Selecting a different chat establishes a new baseline; only later edits are dirty.
      if (trackedActiveChatKey !== activeKey) {
        trackedActiveChatKey = activeKey
        recentChats.delete(activeKey)
        recentChats.set(activeKey, { characterId: activeChaId, chatId: activeChatId })
        if (recentChats.size > recentChatLimit) {
          const [key, oldest] = recentChats.entries().next().value!
          recentChats.delete(key)
          untrack(() => {
            const owner = getDatabase().characters.find(char => char.chaId === oldest.characterId)
            if (owner) unloadInactiveChat(owner, oldest.chatId)
          })
        }
        return
      }
      if (isHydrating(activeChaId, activeChatId)) return
      if (consumeChatSyncApplied(activeChat)) return
      const projectionChange = observeChatGenerationProjection(activeChaId, activeChat)
      if (projectionChange === 'projection') return
      // Legacy streams lack target ownership metadata, so keep the former protection.
      if (projectionChange === 'inactive' && activeChat.isStreaming) return
      markChatWorkingCopyDirty(activeChaId, activeChatId, getChatServerEtag(activeChaId, activeChatId))
      if (changeTracker.chat[0]?.[0] !== activeChaId || changeTracker.chat[0]?.[1] !== activeChatId) {
        changeTracker.chat.unshift([activeChaId, activeChatId])
      }
      saveTimeoutExecute()
    })
  })
  registerSyncedDatabaseHandler(async (data, etag, options) => {
    if (saveInFlight) await saveInFlight
    if (
      options?.revision !== undefined &&
      acceptedEntityRevision !== null &&
      options.revision < acceptedEntityRevision
    ) {
      window.dispatchEvent(
        new CustomEvent('risu-sync-refresh-requested', {
          detail: { allChats: options.authoritativeChatReset },
        }),
      )
      return
    }
    const pendingChanges = structuredClone(changeTracker)
    if (options?.entityEntries && acceptedEntityBaseline) {
      const fetched = new Map(data.characters.map(character => [character.chaId, character]))
      const canonical = entitiesToDatabase(
        structuredClone(mergeEntityEntries(databaseToEntities(acceptedEntityBaseline), options.entityEntries)),
      ) as Database
      for (const character of canonical.characters) {
        const bodies = new Map((fetched.get(character.chaId)?.chats ?? []).map(chat => [chat.id, chat]))
        character.chats = convertStubsToPlaceholders(character.chats).map(stub => {
          const body = bodies.get(stub.id)
          return body && !body._placeholder ? mergeHydratedChatWithMetadata(body, stub) : stub
        })
      }
      data = canonical
    }
    let nextBaseline = data
    if (acceptedEntityBaseline && !options?.authoritativeChatReset) {
      const local = await readEntityWorkingCopy(acceptedEntityBaseline)
      const reconciled = reconcilePendingChanges(acceptedEntityBaseline, local, data)
      data = reconciled.mergedValue
      nextBaseline = reconciled.baseline
    }
    if (!options?.authoritativeChatReset) reconcileHydratedChats(data, options?.serverAppliedChats ?? [])
    syncApplying = true
    try {
      if (options?.authoritativeChatReset) {
        clearUndoHistory()
        discardAllChatWorkingCopies()
        discardAllChatGenerationProjections()
        discardPendingChatSaves()
        entityDeltaSave.clear()
      }
      await replaceRuntimeDatabase(data, options?.serverAppliedChats)
      updateColorScheme()
      updateTextThemeAndCSS()
      updateAnimationDurationMultiplier()
      updateGuisize()
      patcher = new EntityBaseline()
      await patcher.init(nextBaseline)
      acceptPatcherBaseline()
      if (options?.revision !== undefined) {
        acceptedEntityRevision = options.revision
        if (!options.entityEntries) forageStorage.markBootstrapApplied(options.revision)
      }
      forageStorage.setDbEtag(etag)
      updateKnownChatsAfterSuccessfulSave()
      if (!options?.authoritativeChatReset) {
        requeueTrackedChanges(pendingChanges)
        changeTracker.chat = listDirtyChatWorkingCopies().map(chat => [chat.characterId, chat.chatId])
      }
      changed = hasTrackedChanges(changeTracker)
    } finally {
      syncApplying = false
    }
  })

  function requeueChats(chats: SaveChanges['chat']) {
    const pairs = [...chats, ...changeTracker.chat]
    changeTracker.chat = [...new Map(pairs.map(pair => [chatKey(...pair), pair])).values()]
  }

  function requeueTrackedChanges(toSave: SaveChanges) {
    changeTracker.character = [...new Set([...toSave.character, ...changeTracker.character])]
    requeueChats(toSave.chat)
    for (const key of metadataKeys) changeTracker[key] ||= toSave[key]
  }

  function collectChatsToPersist(db: Database, toSave: SaveChanges): [string, string][] {
    const chats = new Map<string, [string, string]>()
    function add(chaId: string, chatId: string) {
      if (chaId && chatId) chats.set(chatKey(chaId, chatId), [chaId, chatId])
    }
    for (const pair of toSave.chat) add(...pair)
    for (const target of listDirtyChatWorkingCopies()) add(target.characterId, target.chatId)
    const changedCharacters = new Set(toSave.character)
    for (const character of db.characters) {
      const known = knownChatIdsByCharacter.get(character.chaId)
      if (known && !changedCharacters.has(character.chaId)) continue
      for (const chat of character.chats ?? []) {
        if (chat?.id && !chat._placeholder && !known?.has(chat.id)) add(character.chaId, chat.id)
      }
    }
    return [...chats.values()]
  }

  function updateKnownChatsAfterSuccessfulSave() {
    knownChatIdsByCharacter.clear()
    for (const character of acceptedEntityBaseline?.characters ?? []) {
      knownChatIdsByCharacter.set(character.chaId, new Set((character.chats ?? []).map(chat => chat.id)))
    }
  }

  async function persistTrackedChanges(toSave: SaveChanges): Promise<SaveAttemptResult> {
    const db = getDatabase()
    if (!db.characters) {
      await sleep(1000)
      return 'noop'
    }

    // A new character's metadata must create the chat rows before saving their bodies.
    const newCharacterIds = new Set(
      db.characters
        .filter(character => !knownChatIdsByCharacter.has(character.chaId))
        .map(character => character.chaId),
    )
    const trackedChats = collectChatsToPersist(db, toSave)
    const deferredNewCharacterChats = trackedChats.filter(([chaId]) => newCharacterIds.has(chaId))
    const existingCharacterChats = trackedChats.filter(([chaId]) => !newCharacterIds.has(chaId))
    const failedChats: [string, string][] = []
    const chatErrors: unknown[] = []
    const persistChat = async (chaId: string, chatId: string, options?: { establishServerBaseline?: boolean }) => {
      const char = db.characters.find(c => c.chaId === chaId)
      if (!char) return
      const chat = char.chats.find(c => c.id === chatId)
      if (!chat || chat._placeholder) return
      try {
        if (options?.establishServerBaseline) {
          const serverChat = await fetchChatFromServer(chaId, chatId)
          if (!serverChat) throw new Error(`New chat metadata was not created for ${chaId}/${chatId}`)
          rebaseChatWorkingCopy(chaId, chatId, getChatServerEtag(chaId, chatId))
        }
        await saveChatToServer(chaId, chatId, chat, {
          tracked: true,
          getChat: () =>
            getDatabase()
              .characters.find(character => character.chaId === chaId)
              ?.chats.find(current => current.id === chatId),
        })
      } catch (e) {
        if (e instanceof ConflictError && acknowledgeProjectionOnlyChatConflict(chaId, chat)) {
          if (e.currentEtag) setChatServerEtag(chaId, chatId, e.currentEtag)
          window.dispatchEvent(new Event('risu-sync-refresh-requested'))
          return
        }
        console.error(`[Save] Failed to save chat ${chaId}/${chatId}:`, e)
        failedChats.push([chaId, chatId])
        chatErrors.push(e)
      }
    }
    for (const [chaId, chatId] of existingCharacterChats) {
      await persistChat(chaId, chatId)
    }
    if (failedChats.length > 0 && !hasMetadataChanges(toSave)) throw new ChatSaveError(failedChats, false, chatErrors)
    await entityDeltaSave.flush()
    const patchData = await patcher.set(db, toSave)
    if (patchData.operations.length > 0) {
      try {
        const baseline = patcher.getBaselineView()
        await entityDeltaSave.save(
          { operations: patchData.operations },
          {
            base: acceptedEntityBaseline,
            local: baseline,
          },
        )
      } catch (error) {
        // An uncertain request must be replayed before advancing the accepted baseline.
        await resetPatcherToAcceptedBaseline()
        throw error
      }
    }
    for (const [chaId, chatId] of deferredNewCharacterChats) {
      await persistChat(chaId, chatId, { establishServerBaseline: true })
    }
    updateKnownChatsAfterSuccessfulSave()

    // Chat failures must not roll back metadata the server already accepted.
    if (failedChats.length > 0) throw new ChatSaveError(failedChats, true, chatErrors)
    return 'saved'
  }
  const saveRetry = new SaveRetryPolicy()
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  function resumeSave() {
    if (retryTimer === undefined) return
    clearTimeout(retryTimer)
    retryTimer = undefined
    changed = true
  }
  window.addEventListener('online', resumeSave)

  async function triggerSave(options?: { requireSuccess?: boolean }): Promise<void> {
    if (syncApplying) {
      if (options?.requireSuccess) throw new SaveConflictError()
      return
    }
    if (saveInFlight) {
      await saveInFlight
      // Shared autosave promises absorb errors; exports must verify a successful attempt.
      if (options?.requireSuccess) return triggerSave(options)
      return
    }
    const toSave = takeTrackedChanges()
    if (!hasTrackedChanges(toSave)) return
    clearTimeout(retryTimer)
    retryTimer = undefined
    let failure: { error: unknown } | undefined
    saveInFlight = (async () => {
      saving.state = true
      try {
        const result = await saveRetry.runAttempt(() => persistTrackedChanges(toSave))
        if (result === 'noop' && hasTrackedChanges(toSave)) {
          if (options?.requireSuccess) throw new SaveConflictError()
          requeueTrackedChanges(toSave)
          changed = true
        }
      } catch (error) {
        if (error instanceof ChatSaveError && error.metadataSaved) {
          requeueChats(error.failedChats)
        } else {
          requeueTrackedChanges(toSave)
        }
        if (options?.requireSuccess) {
          saveRetry.reset()
          changed = true
          failure = { error }
          return
        }
        const decision = saveRetry.recordFailure(error)
        if (!decision.retry) {
          // Keep dirty targets but stop the retry loop and any earlier debounce; a later edit retries with a fresh budget.
          cancelPendingSave()
          changed = false
          saveRetry.reset()
        } else {
          if (!(error instanceof SaveConflictError)) console.error(error)
          retryTimer = setTimeout(resumeSave, decision.delayMs)
        }
        if (decision.notify && !isCancelledSaveConflict(error)) alertError(error)
      } finally {
        saving.state = false
        saveInFlight = null
      }
    })()
    await saveInFlight
    if (failure) throw failure.error
    // A strict caller must also persist edits made during this attempt before exporting.
    if (options?.requireSuccess && hasTrackedChanges(changeTracker)) return triggerSave(options)
  }
  requestImmediateSaveImpl = async options => {
    // Include this call's changes even if an earlier save is still finishing.
    if (saveInFlight) await saveInFlight
    for (const characterId of options?.characterIds ?? []) {
      if (characterId) {
        changeTracker.character = [
          characterId,
          ...changeTracker.character.filter(trackedId => trackedId !== characterId),
        ]
      }
    }
    for (const target of options?.chatTargets ?? []) {
      if (!target.characterId || !target.chatId) continue
      requeueChats([[target.characterId, target.chatId]])
    }
    changed = true
    await tick()
    await triggerSave(options)
  }
  if (onReady) {
    // Initialize reactive dirty tracking before startup migrations edit the database.
    await tick()
    await onReady()
  }
  while (true) {
    if (!changed) {
      await sleep(200)
      continue
    }
    changed = false
    await triggerSave()
    await sleep(100)
  }
}
