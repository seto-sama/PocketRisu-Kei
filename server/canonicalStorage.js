import { withTransaction } from './sqlite.js';
import { codes as API_ERROR_CODES, createApiError } from './utils/apiErrors.js';
import { removeRuntimeCharacterFields } from './persistenceShape.js';
import { migrateLegacyDatabaseBlob, runOnce } from './appDataMigration.js';
import { createLegacyRestoreService } from './dataRestore/index.js';
import { decodeRisuSave } from './utils/risuSave.js';
import { normalizeJSON } from './utils/json.js';
import { importPromptPresetSelection } from '../shared/promptPresetSelection.mjs';
import { createEntityId, ensureUniqueEntityIds } from '../shared/entityIds.mjs';
import { migrateDatabaseTriggers } from '../src/ts/process/triggerDeprecatedV2Migration.ts';
import { createTriggerCodeLogger } from './triggerCodeLog.js';
import { normalizeTrashRetentionDays } from '../shared/trashRetention.mjs';
import { applyGenerationInputMetadata } from './revenant/generationInputMetadata.js';
import { applyMutationPatch } from './revenant/materializer.js';

function assignMissingPersistentIds(dbObj) {
    if (!Array.isArray(dbObj?.characters)) return;
    ensureUniqueEntityIds(dbObj.characters, createEntityId, 'chaId');
    for (const char of dbObj.characters) {
        if (!Array.isArray(char?.chats)) continue;
        // Stub IDs locate bodies stored separately.
        const loaded = char.chats.filter(chat => Array.isArray(chat?.message));
        const stubIds = char.chats.filter(chat => chat && !Array.isArray(chat.message)).map(chat => chat.id);
        ensureUniqueEntityIds(loaded, createEntityId, 'id', stubIds);
        for (const chat of loaded) ensureUniqueEntityIds(chat.message, createEntityId, 'chatId');
    }
}

// Older saves can point at a deleted folder, which hides the chat from every sidebar section.
function normalizeOrphanFolderIds(dbObj) {
    for (const char of dbObj?.characters ?? []) {
        const validIds = new Set((char?.chatFolders ?? []).map(f => f?.id).filter(Boolean));
        for (const chat of char?.chats ?? []) {
            if (chat?.folderId && !validIds.has(chat.folderId)) chat.folderId = null;
        }
    }
}

function createCanonicalStorage({
    sqliteDb,
    kvGet,
    kvSetChunked,
    kvDel,
    kvDelPrefix,
    checkpointWal,
    appDataStore,
    bookmarkStore,
    manualSnapshots,
    logger,
    scheduleBackupAndRotate,
    refreshTrashRetention,
}) {
    const {
        normalizeColdStorageStorageKey,
        normalizeColdStorageBackupBuffer,
        restoreColdStorageInDb,
    } = createLegacyRestoreService({ kvGet, logger });

    let appDataReadyPromise = null;
    const logRemovedTriggerCode = createTriggerCodeLogger(logger);

    function normalizeLegacyDatabaseProjection(dbObj, options) {
        const normalized = normalizeJSON(dbObj);
        importPromptPresetSelection(normalized);
        const coldRestoreResult = restoreColdStorageInDb(normalized, options);
        assignMissingPersistentIds(normalized);
        normalizeOrphanFolderIds(normalized);
        // Normalize before legacy install hashes the projection, matching the store's write boundary.
        migrateDatabaseTriggers(normalized).forEach(logRemovedTriggerCode);
        return { database: normalized, coldRestoreResult };
    }

    let trashRetentionDays = normalizeTrashRetentionDays(undefined);

    function readTrashRetentionDays() {
        return appDataStore.getState().initialized
            ? appDataStore.getRootValue('trashRetentionDays')
            : undefined;
    }

    function syncTrashRetention() {
        const next = normalizeTrashRetentionDays(readTrashRetentionDays());
        if (next === trashRetentionDays) return;
        trashRetentionDays = next;
        const refresh = refreshTrashRetention?.();
        if (refresh) {
            void refresh.catch(error => {
                logger.warn('[Drive] Failed to refresh trash retention:', error);
            });
        }
    }

    function upgradeReleasedData() {
        if (appDataStore.getState().initialized) {
            const projection = appDataStore.exportProjection({ includeMessages: true });
            importPromptPresetSelection(projection);
            restoreColdStorageInDb(projection, { discardFailedChats: true });
            assignMissingPersistentIds(projection);
            normalizeOrphanFolderIds(projection);
            if (bookmarkStore.needsLegacyMigration()) bookmarkStore.migrateLegacyDatabase(projection);
            appDataStore.replaceFromProjection(projection, {
                expectedRevision: appDataStore.getState().revision,
            });
        }
        kvDelPrefix('coldstorage/');
    }

    async function ensureCanonicalStorage() {
        if (appDataReadyPromise) return appDataReadyPromise;
        appDataReadyPromise = (async () => {
            await migrateLegacyDatabaseBlob({
                db: sqliteDb,
                appDataStore,
                kvGet,
                kvSetChunked,
                kvDel,
                decodeLegacyBlob: async raw => {
                    const { database } = normalizeLegacyDatabaseProjection(await decodeRisuSave(raw));
                    // Relational rows omit chatPage and runtime fields; verify against that shape.
                    for (const char of database.characters ?? []) removeRuntimeCharacterFields(char);
                    return database;
                },
                normalizeProjection: normalizeJSON,
            });
            runOnce(sqliteDb, 'released-data-upgrade', upgradeReleasedData);
            runOnce(sqliteDb, 'stored-trigger-v2', () => {
                if (!appDataStore.getState().initialized) return;
                // Reuse write normalization without loading or replacing chat bodies.
                appDataStore.syncStartupProjection(appDataStore.exportProjection({ includeMessages: false }));
            });
            await manualSnapshots.importManualSnapshotFiles();
            syncTrashRetention();
        })().catch(error => {
            appDataReadyPromise = null;
            throw error;
        });
        return appDataReadyPromise;
    }

    async function prepareDatabaseExport() {
        await ensureCanonicalStorage();

        const checkpoint = checkpointWal('FULL');
        if (!checkpoint
            || checkpoint.busy > 0
            || checkpoint.log !== checkpoint.checkpointed) {
            throw createApiError(API_ERROR_CODES.DATABASE_LOCKED, 503, checkpoint && {
                busy: checkpoint.busy,
                log: checkpoint.log,
                checkpointed: checkpoint.checkpointed,
            });
        }
    }

    async function loadCanonicalChat(characterId, chatId) {
        await ensureCanonicalStorage();
        if (!appDataStore.getState().initialized || !characterId || !chatId) return undefined;
        return appDataStore.getChatState(characterId, chatId);
    }

    // Read activity metadata inside the transaction so devices don't race on client snapshots.
    async function persistCanonicalChat({
        characterId,
        chatId,
        chat,
        expectedEtag,
        generationInput = false,
        mutationPatch,
    }) {
        await ensureCanonicalStorage();
        if (!appDataStore.getState().initialized) {
            throw new Error('Canonical relational database is missing');
        }
        let committed;
        let metadata;
        withTransaction(sqliteDb, () => {
            committed = appDataStore.commitChat(characterId, chatId, chat, expectedEtag);
            if (!generationInput && !mutationPatch) return;
            const nextDb = appDataStore.exportProjection({ includeMessages: false });
            if (generationInput) {
                metadata = applyGenerationInputMetadata(nextDb, characterId);
                if (!metadata) {
                    const error = new Error('Generation input character not found');
                    error.httpStatus = 404;
                    throw error;
                }
            }
            if (mutationPatch) applyMutationPatch(nextDb, characterId, mutationPatch);
            appDataStore.syncStartupProjection(nextDb);
        });
        try {
            scheduleBackupAndRotate();
        } catch (error) {
            logger.warn('[CanonicalChat] Backup rotation failed:', error);
        }
        return { ...committed, metadata };
    }

    return {
        normalizeColdStorageStorageKey,
        normalizeColdStorageBackupBuffer,
        normalizeLegacyDatabaseProjection,
        readTrashRetentionDays,
        syncTrashRetention,
        ensureCanonicalStorage,
        prepareDatabaseExport,
        loadCanonicalChat,
        persistCanonicalChat,
    };
}

export { createCanonicalStorage };
