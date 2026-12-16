import { databaseToEntities } from '../../shared/entities.mjs';
import { removeRuntimeCharacterFields } from '../persistenceShape.js';
import { decodeRisuSave } from '../utils/risuSave.js';
import { normalizeJSON } from '../../src/ts/storage/normalizeJSON.ts';
import { importPromptPresetSelection } from '../../shared/promptPresetSelection.mjs';
import { migrateDatabaseTriggers } from '../../src/ts/process/triggerDeprecatedV2Migration.ts';
import { migrateLegacyDatabaseBlob, runOnce } from './appDataMigration.js';
import { createMigrationProgress } from './migrationProgress.js';

export async function migrateAppData({
    sqliteDb, kvGet, kvSetChunked, kvDel, kvDelPrefix, appDataStore, bookmarkStore,
    normalizeLegacyDatabaseProjection, restoreColdStorageInDb, logRemovedTriggerCode,
}) {
    function upgradeReleasedData() {
        const targets = appDataStore.listEntityTargets().filter(target => target.kind === 'character');
        const progress = createMigrationProgress('Saved data', appDataStore.getState().initialized ? targets.length + 1 : 0);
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
            progress.advance();
            for (const target of targets) {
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
                progress.advance();
            }
        }
        bookmarkStore.migrateLegacyRecords(records());
        kvDelPrefix('coldstorage/');
        progress.finish();
    }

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
    runOnce(sqliteDb, 'bookmark-tags-to-settings', () => {
        const legacyTags = bookmarkStore.takeLegacyTags();
        if (!legacyTags.length || !appDataStore.getState().initialized) return;
        const settings = appDataStore.getEntity({ kind: 'settings' });
        const current = Array.isArray(settings.bookmarkTags) ? settings.bookmarkTags : [];
        const known = new Set(current.map(tag => tag?.id));
        settings.bookmarkTags = [...current, ...legacyTags.filter(tag => !known.has(tag.id))];
        appDataStore.commitEntities([{ target: { kind: 'settings' }, value: settings }]);
    });
    runOnce(sqliteDb, 'stored-trigger-v2', () => {
        if (!appDataStore.getState().initialized) return;
        const targets = appDataStore.listEntityTargets().filter(target =>
            target.kind === 'character' || (target.kind === 'collection' && target.field === 'modules'));
        const progress = createMigrationProgress('Trigger scripts', targets.length);
        // Reuse write normalization without loading or replacing chat bodies.
        for (const target of targets) {
            const value = appDataStore.getEntity(target);
            const fragment = target.kind === 'character' ? { characters: [value] } : { modules: value };
            migrateDatabaseTriggers(fragment).forEach(logRemovedTriggerCode);
            appDataStore.commitEntities([{ target, value }]);
            progress.advance();
        }
        progress.finish();
    });
}
