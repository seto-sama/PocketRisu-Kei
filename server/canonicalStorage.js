import { databaseToEntities } from '../shared/entities.mjs';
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
        function* records() {
            if (!appDataStore.getState().initialized) return;
            const root = {
                ...appDataStore.getEntity({ kind: 'settings' }),
                botPresets: appDataStore.getEntity({ kind: 'collection', field: 'botPresets' }),
                pluginCustomStorage: appDataStore.getEntity({ kind: 'plugin-storage' }),
            };
            importPromptPresetSelection(root);
            restoreColdStorageInDb(root, { discardFailedChats: true });
            yield root;
            appDataStore.commitEntities(databaseToEntities(root).filter(({ target }) =>
                target.kind !== 'character-index'));
            for (const target of appDataStore.listEntityTargets().filter(target => target.kind === 'character')) {
                const character = appDataStore.getEntity(target);
                character.chats = character.chats.map(chat => appDataStore.getChatState(target.id, chat.id).chat);
                const { database } = normalizeLegacyDatabaseProjection({ characters: [character] }, { discardFailedChats: true });
                yield database;
                const value = database.characters[0];
                value.chaId = target.id;
                appDataStore.commitEntities([{ target, value }]);
                for (const chat of value.chats ?? []) {
                    appDataStore.commitChat(target.id, chat.id, chat, appDataStore.getChatState(target.id, chat.id)?.etag);
                }
            }
        }
        bookmarkStore.migrateLegacyRecords(records());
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
                for (const entry of appDataStore.iterateEntities()) {
                    if (entry.target.kind === 'character' || (entry.target.kind === 'collection' && entry.target.field === 'modules')) {
                        const fragment = entry.target.kind === 'character' ? { characters: [entry.value] } : { modules: entry.value };
                        migrateDatabaseTriggers(fragment).forEach(logRemovedTriggerCode);
                        appDataStore.commitEntities([entry]);
                    }
                }
            });
            await manualSnapshots.migrateLegacySnapshots();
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
        let entities;
        withTransaction(sqliteDb, () => {
            committed = appDataStore.commitChat(characterId, chatId, chat, expectedEtag);
            if (!generationInput && !mutationPatch) return;
            const settings = appDataStore.getEntity({ kind: 'settings' });
            const character = appDataStore.getEntity({ kind: 'character', id: characterId });
            const nextDb = { ...settings, characters: character ? [character] : [] };
            if (Object.hasOwn(mutationPatch?.database ?? {}, 'personas')) nextDb.personas = appDataStore.getEntity({ kind: 'collection', field: 'personas' });
            if (generationInput) {
                metadata = applyGenerationInputMetadata(nextDb, characterId);
                if (!metadata) {
                    const error = new Error('Generation input character not found');
                    error.httpStatus = 404;
                    throw error;
                }
            }
            if (mutationPatch) applyMutationPatch(nextDb, characterId, mutationPatch);
            const updates = databaseToEntities(nextDb).filter(({ target }) => target.kind !== 'character-index');
            appDataStore.commitEntities(updates);
            entities = updates.map(({ target }) => target);
        });
        try {
            scheduleBackupAndRotate();
        } catch (error) {
            logger.warn('[CanonicalChat] Backup rotation failed:', error);
        }
        return { ...committed, metadata, entities };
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
