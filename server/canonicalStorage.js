import { databaseToEntities } from '../shared/entities.mjs'
import { createAppDataStore } from './appDataStore.js'
import { createSnapshotService } from './snapshots.js'
import { codes as API_ERROR_CODES, createApiError } from './utils/apiErrors.js'
import { migrateAppData } from './migrations/appDataStartup.js'
import { createLegacyRestoreService } from './dataRestore/index.js'
import { normalizeJSON } from '../src/ts/storage/normalizeJSON.ts'
import { importPromptPresetSelection } from '../shared/promptPresetSelection.mjs'
import { createEntityId, ensureUniqueEntityIds } from '../shared/entityIds.mjs'
import { migrateDatabaseTriggers } from '../src/ts/process/triggerDeprecatedV2Migration.ts'
import { createTriggerCodeLogger } from './triggerCodeLog.js'
import { normalizeTrashRetentionDays } from '../shared/trashRetention.mjs'
import { applyGenerationInputMetadata } from './revenant/generationInputMetadata.js'
import { applyMutationPatch } from './revenant/materializer.js'

function assignMissingPersistentIds(dbObj) {
  if (!Array.isArray(dbObj?.characters)) return
  ensureUniqueEntityIds(dbObj.characters, createEntityId, 'chaId')
  for (const char of dbObj.characters) {
    if (!Array.isArray(char?.chats)) continue
    // Stub IDs locate bodies stored separately.
    const loaded = char.chats.filter(chat => Array.isArray(chat?.message))
    const stubIds = char.chats.filter(chat => chat && !Array.isArray(chat.message)).map(chat => chat.id)
    ensureUniqueEntityIds(loaded, createEntityId, 'id', stubIds)
    for (const chat of loaded) ensureUniqueEntityIds(chat.message, createEntityId, 'chatId')
  }
}

// Older saves can point at a deleted folder, which hides the chat from every sidebar section.
function normalizeOrphanFolderIds(dbObj) {
  for (const char of dbObj?.characters ?? []) {
    const validIds = new Set((char?.chatFolders ?? []).map(f => f?.id).filter(Boolean))
    for (const chat of char?.chats ?? []) {
      if (chat?.folderId && !validIds.has(chat.folderId)) chat.folderId = null
    }
  }
}

function createCanonicalStorage(options) {
  const { sqliteDb, kvGet, checkpointWal, logger, refreshTrashRetention } = options
  const logRemovedTriggerCode = createTriggerCodeLogger(logger)
  const appDataStore = createAppDataStore(sqliteDb, { onTriggerCodeRemoved: logRemovedTriggerCode })
  const snapshots = createSnapshotService({
    ...options,
    appDataStore,
    prepareDatabaseExport,
    normalizeLegacyDatabaseProjection,
    syncTrashRetention,
  })
  const { normalizeColdStorageStorageKey, normalizeColdStorageBackupBuffer, restoreColdStorageInDb } =
    createLegacyRestoreService({ kvGet, logger })

  function normalizeLegacyDatabaseProjection(dbObj, options) {
    const normalized = normalizeJSON(dbObj)
    importPromptPresetSelection(normalized)
    const coldRestoreResult = restoreColdStorageInDb(normalized, options)
    assignMissingPersistentIds(normalized)
    normalizeOrphanFolderIds(normalized)
    // Normalize before legacy install hashes the projection, matching the store's write boundary.
    migrateDatabaseTriggers(normalized).forEach(logRemovedTriggerCode)
    return { database: normalized, coldRestoreResult }
  }
  let trashRetentionDays

  function readTrashRetentionDays() {
    return appDataStore.getState().initialized ? appDataStore.getRootValue('trashRetentionDays') : undefined
  }

  function syncTrashRetention() {
    const next = normalizeTrashRetentionDays(readTrashRetentionDays())
    if (next === trashRetentionDays) return
    trashRetentionDays = next
    void refreshTrashRetention()
  }

  async function initialize() {
    await migrateAppData({
      ...options,
      appDataStore,
      normalizeLegacyDatabaseProjection,
      restoreColdStorageInDb,
      logRemovedTriggerCode,
    })
    await snapshots.migrateLegacySnapshots()
    appDataStore.bookmarkStore.pruneMissingChats()
    trashRetentionDays = normalizeTrashRetentionDays(readTrashRetentionDays())
  }

  function prepareDatabaseExport() {
    const checkpoint = checkpointWal('FULL')
    if (!checkpoint || checkpoint.busy > 0 || checkpoint.log !== checkpoint.checkpointed) {
      throw createApiError(
        API_ERROR_CODES.DATABASE_LOCKED,
        503,
        checkpoint && {
          busy: checkpoint.busy,
          log: checkpoint.log,
          checkpointed: checkpoint.checkpointed,
        },
      )
    }
  }

  // Read activity metadata inside the transaction so devices don't race on client snapshots.
  function persistCanonicalChat({
    characterId,
    chatId,
    chat,
    expectedEtag,
    changes,
    generationInput = false,
    mutationPatch,
  }) {
    if (!appDataStore.getState().initialized) throw new Error('Canonical relational database is missing')
    let committed
    let metadata
    let entities
    appDataStore.transaction(() => {
      committed =
        changes !== undefined
          ? appDataStore.commitChatDelta(characterId, chatId, changes, expectedEtag)
          : appDataStore.commitChat(characterId, chatId, chat, expectedEtag)
      if (!generationInput && !mutationPatch) return
      const settings = appDataStore.getEntity({ kind: 'settings' })
      const character = appDataStore.getEntity({ kind: 'character', id: characterId })
      const nextDb = { ...settings, characters: character ? [character] : [] }
      if (Object.hasOwn(mutationPatch?.database ?? {}, 'personas')) {
        nextDb.personas = appDataStore.getEntity({ kind: 'collection', field: 'personas' })
      }
      if (generationInput) {
        metadata = applyGenerationInputMetadata(nextDb, characterId)
        if (!metadata) {
          const error = new Error('Generation input character not found')
          error.httpStatus = 404
          throw error
        }
      }
      if (mutationPatch) applyMutationPatch(nextDb, characterId, mutationPatch)
      const updates = databaseToEntities(nextDb).filter(({ target }) => target.kind !== 'character-index')
      appDataStore.commitEntities(updates)
      entities = updates.map(({ target }) => target)
    })
    try {
      snapshots.scheduleBackupAndRotate()
    } catch (error) {
      logger.warn('[CanonicalChat] Backup rotation failed:', error)
    }
    return { ...committed, metadata, entities }
  }
  return {
    normalizeColdStorageStorageKey,
    normalizeColdStorageBackupBuffer,
    normalizeLegacyDatabaseProjection,
    readTrashRetentionDays,
    syncTrashRetention,
    initialize,
    appDataStore,
    snapshots,
    prepareDatabaseExport,
    persistCanonicalChat,
  }
}

export { createCanonicalStorage }
