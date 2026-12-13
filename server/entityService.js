import { DeltaConflictError, DeltaValidationError, valuesEqual } from '../shared/guardedDelta.mjs';
import { entityKey, createEntityDelta, applyEntityDelta } from '../shared/entities.mjs';
import { filterHiddenFolders, guardHiddenDelta, mergeHiddenFolders } from './privacyGuardFilter.js';
import { filterPluginStorage, restoreExcludedPluginStorage } from './pluginStorageProjection.js';
import { characterToPersistentShape, serverOwnedCharacterFields, serverOwnedRootFields } from './persistenceShape.js';
import { chatMetadataFields } from '../shared/chatShape.mjs';
import { EntityIdValidationError, ensureUniqueEntityIds } from '../shared/entityIds.mjs';
import { AppDataConflictError } from './appDataStore.js';

class EntityServiceError extends Error {
    constructor(message, status = 400, options = {}) {
        super(message);
        this.status = status;
        this.code = options.code ?? (status === 409 ? 'ENTITY_CONFLICT' : 'INVALID_ENTITY_REQUEST');
        Object.assign(this, options);
    }
}

function createEntityService({ appDataStore: store }) {
    function policyContext(options) {
        return {
            ...(options.hideFolders ? store.exportFolderProjection() : { characters: [] }),
            plugins: store.getEntity({ kind: 'collection', field: 'plugins' }),
            pluginStorageMeta: store.getRootValue('pluginStorageMeta'),
        };
    }

    function visibleValue(target, value, context, options) {
        if (target.kind === 'settings') {
            const result = { ...value };
            if (options.hideFolders && Object.hasOwn(value, 'characterOrder')) result.characterOrder = filterHiddenFolders(context).characterOrder;
            if (Object.hasOwn(value, 'pluginStorageMeta')) {
                result.pluginStorageMeta = filterPluginStorage({ ...context, ...value }, options).pluginStorageMeta;
            }
            return result;
        }
        if (target.kind === 'plugin-storage') {
            if (value === undefined) return undefined;
            return filterPluginStorage({ ...context, pluginCustomStorage: value }, options).pluginCustomStorage;
        }
        if (options.hideFolders && (target.kind === 'character' || target.kind === 'character-index')) {
            const visible = filterHiddenFolders(context).characters;
            return target.kind === 'character' ? visible.find(item => item.chaId === target.id)
                : value.filter(({ chaId }) => visible.some(item => item.chaId === chaId));
        }
        return value;
    }

    function read(targets, options = {}) {
        return store.transaction(() => {
            const snapshot = store.readEntities(targets);
            const context = policyContext(options);
            return {
                revision: snapshot.revision, etag: snapshot.projectionEtag,
                initialized: snapshot.initialized, updatedAt: snapshot.updatedAt,
                entries: snapshot.entries.map(({ target, value }) => ({ target, value: visibleValue(target, value, context, options) })),
            };
        });
    }

    function preserveOwned(incoming, canonical, fields) {
        if (incoming === undefined) return incoming;
        const result = { ...incoming };
        for (const field of fields) {
            if (Object.hasOwn(canonical ?? {}, field)) result[field] = canonical[field];
            else delete result[field];
        }
        return result;
    }

    function apply(request, options = {}) {
        return store.transaction(() => {
            try {
                if (!Array.isArray(request?.operations)) throw new TypeError('operations must be an array');
                const seen = new Set();
                const context = policyContext(options);
                const updates = request.operations.map(({ target, changes }) => {
                    const key = entityKey(target);
                    if (seen.has(key)) throw new TypeError('Duplicate entity target');
                    seen.add(key);
                    if (!Array.isArray(changes)) throw new TypeError('changes must be an array');
                    if (changes.some(change => !Array.isArray(change.path) || change.path[0] !== 'value'
                        || (change.path.length === 1 && change.kind === 'value' && change.before?.exists && change.after?.exists))) {
                        throw new TypeError('Existing entities require field or ID-based changes');
                    }
                    const canonical = store.getEntity(target);
                    const visible = visibleValue(target, canonical, context, options);
                    if (target.kind === 'character' && canonical && !visible) throw new EntityServiceError('Character is hidden', 409);
                    if (options.hideFolders && (target.kind === 'character' || target.kind === 'settings')) {
                        const prefix = target.kind === 'character' ? ['characters', { key: 'chaId', value: target.id }] : [];
                        guardHiddenDelta(context, changes.map(change => ({ ...change, path: [...prefix, ...change.path.slice(1)] })));
                    }
                    let value = applyEntityDelta(visible, changes);
                    if (target.kind === 'character' && value !== undefined) {
                        if ((value.chats ?? []).some(chat => Object.keys(chat).some(field => field !== '_stub' && !chatMetadataFields.includes(field)))) {
                            throw new EntityServiceError('Chat bodies use the chat content API', 409, { code: 'CHAT_GUARD_REJECTED' });
                        }
                        value = preserveOwned(characterToPersistentShape(value), canonical, serverOwnedCharacterFields);
                        if (options.hideFolders && canonical) value = mergeHiddenFolders(
                            { characters: [canonical] }, { characters: [value] },
                        ).characters[0];
                    }
                    if (target.kind === 'character-index' && options.hideFolders) {
                        // Apply ID-based list edits to the full index so omitted hidden IDs survive.
                        guardHiddenDelta(context, changes);
                        value = applyEntityDelta(canonical, changes);
                    }
                    if (target.kind === 'settings' && value) {
                        if (options.hideFolders) value = mergeHiddenFolders(
                            { ...context, characters: [] }, { ...value, characters: [] },
                        );
                        delete value.characters;
                        const restored = restoreExcludedPluginStorage({ ...context, ...value }, context, options);
                        if (Object.hasOwn(value, 'pluginStorageMeta') || !valuesEqual(
                            filterPluginStorage(context, options).pluginStorageMeta, context.pluginStorageMeta,
                        )) value.pluginStorageMeta = restored.pluginStorageMeta;
                        for (const [field, owned] of Object.entries(serverOwnedRootFields)) {
                            if (Object.hasOwn(value, field) || Object.hasOwn(canonical, field)) value[field] = preserveOwned(value[field] ?? {}, canonical[field], owned);
                        }
                    }
                    if (target.kind === 'plugin-storage' && !valuesEqual(visible, canonical)) {
                        value = restoreExcludedPluginStorage({ ...context, pluginCustomStorage: value },
                            { ...context, pluginCustomStorage: canonical }, options).pluginCustomStorage;
                    }
                    return { target, value };
                });
                const result = store.commitEntities(updates, options);
                return { success: true, ...result, entities: updates.map(({ target }) => target) };
            } catch (error) {
                if (error instanceof EntityServiceError) throw error;
                if (error instanceof DeltaConflictError || error instanceof AppDataConflictError) {
                    const state = store.getState();
                    throw new EntityServiceError(error.message, 409, {
                        currentEtag: state.projectionEtag, currentRevision: state.revision,
                        conflicts: error.conflicts?.map(item => item.change.path),
                    });
                }
                if (error instanceof TypeError || error instanceof DeltaValidationError || error instanceof EntityIdValidationError) {
                    throw new EntityServiceError(error.message);
                }
                throw error;
            }
        });
    }

    function initialize(entries, expectedRevision = 0, chats = []) {
        if (expectedRevision !== 0 || !Array.isArray(entries)) throw new EntityServiceError('Invalid initialization');
        return store.transaction(() => {
            if (!Array.isArray(chats)) throw new EntityServiceError('Invalid initial chats');
            const operations = entries.map(({ target, value }) => ({ target, changes: createEntityDelta(store.getEntity(target), value, target) }));
            const result = apply({ operations }, { initialize: true, expectedRevision });
            const seen = new Set();
            for (const { characterId, chatId, chat } of chats) {
                const key = JSON.stringify([characterId, chatId]);
                if (seen.has(key) || !store.hasChat(characterId, chatId)) throw new EntityServiceError('Invalid initial chat target');
                seen.add(key);
                try {
                    ensureUniqueEntityIds(chat.message, undefined, 'chatId');
                    const committed = store.commitChat(characterId, chatId, chat, store.getChatState(characterId, chatId).etag);
                    if (committed.bookmarksChanged) result.bookmarksChanged = true;
                } catch (error) {
                    if (error instanceof EntityIdValidationError) throw new EntityServiceError(error.message);
                    throw error;
                }
            }
            return { ...result, revision: store.getState().revision };
        });
    }

    return { read, apply, initialize };
}

export { createEntityService, EntityServiceError };
