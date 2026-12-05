import { withTransaction } from './sqlite.js';
import nodeCrypto from 'node:crypto';
import { codes as API_ERROR_CODES, createApiError } from './utils/apiErrors.js';
import { removeRuntimeCharacterFields } from './persistenceShape.js';
import {
    AppDataMigrationCleanupError,
    createAppDataMigration,
    migratePromptPresetSelection,
    migrateTriggerCode,
} from './appDataMigration.js';
import { createLegacyRestoreService } from './dataRestore/index.js';
import { decodeRisuSave } from './utils/risuSave.js';
import { normalizeJSON } from './utils/json.js';
import { importPromptPresetSelection } from '../shared/promptPresetSelection.mjs';
import { removeDatabaseTriggerCode } from '../shared/triggerCode.mjs';
import { createTriggerCodeLogger } from './triggerCodeLog.js';
import { normalizeTrashRetentionDays } from '../shared/trashRetention.mjs';
import { applyGenerationInputMetadata } from './revenant/generationInputMetadata.js';
import { applyMutationPatch } from './revenant/materializer.js';

function assignMissingPersistentIds(dbObj) {
    let changed = false;
    if (!dbObj?.characters) return changed;
    const characterIds = new Set();
    for (const char of dbObj.characters) {
        if (!char) continue;
        if (!char.chaId || characterIds.has(char.chaId)) {
            char.chaId = nodeCrypto.randomUUID();
            changed = true;
        }
        characterIds.add(char.chaId);
        if (!char?.chats) continue;
        const chatIds = new Set();
        for (const chat of char.chats) {
            // A metadata-only legacy entry names a body stored elsewhere; renaming would orphan it.
            if (!Array.isArray(chat?.message)) continue;
            if (!chat.id || chatIds.has(chat.id)) {
                chat.id = nodeCrypto.randomUUID();
                changed = true;
            }
            chatIds.add(chat.id);
            const messageIds = new Set();
            for (const message of chat.message) {
                if (!message) continue;
                if (typeof message.chatId !== 'string' || !message.chatId || messageIds.has(message.chatId)) {
                    message.chatId = nodeCrypto.randomUUID();
                    changed = true;
                }
                messageIds.add(message.chatId);
            }
        }
    }
    return changed;
}

// Older saves can point at a deleted folder, which hides the chat from every sidebar section.
function normalizeOrphanFolderIds(dbObj) {
    let changed = false;
    if (!dbObj?.characters) return changed;
    for (const char of dbObj.characters) {
        if (!char?.chats) continue;
        const validIds = new Set((char.chatFolders ?? []).map(f => f?.id).filter(Boolean));
        for (const chat of char.chats) {
            if (!chat) continue;
            if (chat.folderId && !validIds.has(chat.folderId)) {
                chat.folderId = null;
                changed = true;
            }
        }
    }
    return changed;
}

function createCanonicalStorage({
    sqliteDb,
    kvGet,
    kvSetChunked,
    kvDel,
    kvCount,
    kvDelPrefix,
    checkpointWal,
    appDataStore,
    bookmarkStore,
    logger,
    scheduleBackupAndRotate,
    refreshTrashRetention,
}) {
    const {
        normalizeColdStorageStorageKey,
        normalizeColdStorageBackupBuffer,
        hasColdStorage,
        restoreColdStorageInDb,
    } = createLegacyRestoreService({ kvGet, logger });

    const appDataMigration = createAppDataMigration({
        db: sqliteDb,
        appDataStore,
        kv: {
            get: kvGet,
            delete: kvDel,
        },
        decodeLegacyBlob: async raw => {
            const decoded = await decodeRisuSave(raw);
            const { database } = normalizeLegacyDatabaseProjection(decoded);
            // Relational rows omit chatPage and runtime fields; verify against that shape.
            for (const char of database.characters ?? []) removeRuntimeCharacterFields(char);
            return database;
        },
        normalizeProjection: normalizeJSON,
    });

    let appDataReadyPromise = null;
    const logRemovedTriggerCode = createTriggerCodeLogger(logger);

    function normalizeLegacyDatabaseProjection(dbObj, options) {
        const normalized = normalizeJSON(dbObj);
        importPromptPresetSelection(normalized);
        assignMissingPersistentIds(normalized);
        normalizeOrphanFolderIds(normalized);

        const coldRestoreResult = restoreColdStorageInDb(normalized, options);
        // Strip before legacy install hashes the projection, or the store's own stripping fails verification.
        removeDatabaseTriggerCode(normalized).forEach(logRemovedTriggerCode);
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

    async function ensureCanonicalStorage() {
        if (appDataReadyPromise) return appDataReadyPromise;
        appDataReadyPromise = (async () => {
            // Keep the exact pre-cutover bytes for downgrade or recovery.
            const originalLegacyBlob = kvGet('database/database.bin');
            if (originalLegacyBlob
                && !appDataStore.getState().initialized
                && !appDataMigration.getMarker()) {
                const sourceHash = nodeCrypto.createHash('sha256')
                    .update(originalLegacyBlob)
                    .digest('hex');
                const backupKey = `migration-backup/pre-relational-${sourceHash.slice(0, 16)}.bin`;
                if (!kvGet(backupKey)) {
                    kvSetChunked(backupKey, Buffer.from(originalLegacyBlob));
                }
            }
            try {
                await appDataMigration.run();
            } catch (error) {
                if (!(error instanceof AppDataMigrationCleanupError)
                    || !appDataStore.getState().initialized) {
                    throw error;
                }
                logger.warn('[AppData] Canonical rows installed; legacy blob cleanup will retry:', error);
            }

            migratePromptPresetSelection({ db: sqliteDb, appDataStore });
            migrateTriggerCode({ db: sqliteDb, appDataStore });

            if (appDataStore.getState().initialized) {
                const fullProjection = appDataStore.exportProjection({ includeMessages: true });
                // Resolve stubs left by older releases before removing cold-storage entries.
                const coldRestored = hasColdStorage(fullProjection);
                if (coldRestored) restoreColdStorageInDb(fullProjection, { discardFailedChats: true });
                const idsAssigned = assignMissingPersistentIds(fullProjection);
                const bookmarkMigration = bookmarkStore.needsLegacyMigration()
                    ? bookmarkStore.migrateLegacyDatabase(fullProjection)
                    : { changed: false };
                if (coldRestored || idsAssigned || bookmarkMigration.changed) {
                    appDataStore.replaceFromProjection(fullProjection, {
                        expectedRevision: appDataStore.getState().revision,
                    });
                }
                if (kvCount('coldstorage/') > 0) kvDelPrefix('coldstorage/');
            }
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
