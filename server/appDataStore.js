import { migrateLegacyPluginStorage } from './migrations/pluginStorage.js';
import { columnNames } from './migrations/schema.js';
import { toBuffer, withTransaction } from './sqlite.js';
import { PLUGIN_STORAGE_TABLE_SQL } from './appDataSchema.js';
import crypto from 'node:crypto';
import { hashedStorageKey, llmTranslateCachePrefix } from '../shared/cacheStorage.mjs';
import { createContentReferenceCollector, validateReferenceCandidates, matchContentReferences } from '../shared/contentReferences.mjs';
import { Packr, Unpackr } from 'msgpackr';
import { collectionFields, collectionIdentity, entityKey, databaseToEntities } from '../shared/entities.mjs';
import { valuesEqual } from '../shared/guardedDelta.mjs';
import { normalizeJSON } from './utils/json.js';
import { createBookmarkStore } from './bookmarkStore.js';
import {
    computeChatEtag,
    MISSING_CHAT_ETAG,
    mergeChatMetadata,
    prepareChatCommit,
    applyChatChanges,
    CanonicalChatCommitError,
} from './chatStore.js';
import { characterToPersistentShape } from './persistenceShape.js';
import { chatProjections } from '../shared/chatProjections.mjs';
import { chatMetadataFields, chatToStub, runtimeOnlyChatFields } from '../shared/chatShape.mjs';
import { assertDatabaseIds, assertUniqueEntityIds, ensureDatabaseIds, ensureUniqueEntityIds } from '../shared/entityIds.mjs';
import { normalizePromptPresetSelection } from '../shared/promptPresetSelection.mjs';
import { migrateDatabaseTriggers } from '../src/ts/process/triggerDeprecatedV2Migration.ts';
import {
    classifiedPluginOwner,
    installedV3Plugins,
} from './pluginStorageProjection.js';

const STATE_ROW_ID = 1;

const packr = new Packr({ useRecords: false });
const unpackr = new Unpackr({ int64AsType: 'number', useRecords: false });

// Large, independently edited collections get their own rows; the rest stay root settings.
const SPECIAL_ROOT_FIELDS = new Map([
    ['characters', { kind: 'characters' }],
    ...Object.entries(collectionFields).map(([field, [kind, collection]]) => [field, { kind, collection }]),
    ['pluginCustomStorage', { kind: 'plugin-storage' }],
]);

class AppDataConflictError extends Error {
    constructor(message, options = {}) {
        super(message);
        this.name = 'AppDataConflictError';
        this.currentRevision = options.currentRevision;
        this.currentEtag = options.currentEtag;
    }
}

function encodeValue(value) {
    return Buffer.from(packr.pack(value));
}

function decodeValue(value) {
    if (value === null || value === undefined) return undefined;
    return unpackr.unpack(value);
}

// Stored payloads use this packr format, so they are spliced in without decoding.
function encodeWithMessagePayloads(value, messagePayloads) {
    const prefix = packr.pack(value).subarray(0, -1);
    const count = messagePayloads.length;
    let header;
    if (count < 16) {
        header = Buffer.from([0x90 | count]);
    } else if (count < 0x10000) {
        header = Buffer.allocUnsafe(3);
        header[0] = 0xdc;
        header.writeUInt16BE(count, 1);
    } else {
        header = Buffer.allocUnsafe(5);
        header[0] = 0xdd;
        header.writeUInt32BE(count, 1);
    }
    return Buffer.concat([prefix, header, ...messagePayloads]);
}

function withoutKeys(value, keys) {
    const result = { ...(value ?? {}) };
    for (const key of keys) delete result[key];
    return result;
}

function normalizedProjection(value, onTriggerCodeRemoved, checkIds = assertDatabaseIds) {
    const normalized = normalizeJSON(value ?? {});
    if (!normalized || typeof normalized !== 'object' || Array.isArray(normalized)) {
        throw new TypeError('Database projection must be an object');
    }
    normalized.characters ??= [];
    checkIds(normalized);
    normalizePromptPresetSelection(normalized);
    for (const removed of migrateDatabaseTriggers(normalized)) onTriggerCodeRemoved?.(removed);
    return normalized;
}

function uniqueKey(candidate, position, used) {
    const base = typeof candidate === 'string' && candidate.length > 0
        ? candidate
        : `@${position}`;
    let key = base;
    let suffix = 1;
    while (used.has(key)) {
        key = `${base}#${suffix++}`;
    }
    used.add(key);
    return key;
}

function collectionItemKey(item, position, used) {
    return uniqueKey(item?.id ?? item?.name, position, used);
}

// Rebuild list metadata from fields; an incoming `_stub` marker is never trusted.
function chatMetadata(chat, chatId) {
    return chatToStub({ ...withoutKeys(chat, ['_stub']), id: chatId });
}

function chatContent(chat) {
    // Never copy stub metadata into the body, or a removed stub key reappears on hydration.
    return withoutKeys(chat, [
        ...chatMetadataFields, ...runtimeOnlyChatFields, 'message',
    ]);
}

function characterMetadata(character) {
    return withoutKeys(characterToPersistentShape(character ?? {}), ['chaId', 'chats']);
}

function encodedEqual(left, right) {
    return encodeValue(left).equals(encodeValue(right));
}

function createAppDataStore(db, { onTriggerCodeRemoved } = {}) {
    if (typeof db?.prepare !== 'function') {
        throw new TypeError('createAppDataStore requires a SQLite database');
    }
    const sql = db.createTagStore();
    const bookmarkStore = createBookmarkStore(db);
    const syncEpoch = crypto.randomUUID();

    db.exec(`
      CREATE TABLE IF NOT EXISTS data_state (
        id             INTEGER PRIMARY KEY CHECK (id = 1),
        revision       INTEGER NOT NULL DEFAULT 0,
        initialized    INTEGER NOT NULL DEFAULT 0,
        updated_at     INTEGER NOT NULL,
        metadata_revision INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS root_fields (
        field_key  TEXT PRIMARY KEY,
        position   INTEGER NOT NULL UNIQUE,
        field_kind TEXT NOT NULL,
        collection TEXT,
        payload    BLOB,
        revision   INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS presets (
        collection TEXT NOT NULL,
        item_key    TEXT NOT NULL,
        position    INTEGER NOT NULL,
        payload     BLOB NOT NULL,
        revision    INTEGER NOT NULL,
        PRIMARY KEY (collection, item_key),
        UNIQUE (collection, position)
      );

      CREATE TABLE IF NOT EXISTS modules (
        item_key  TEXT PRIMARY KEY,
        position  INTEGER NOT NULL UNIQUE,
        payload   BLOB NOT NULL,
        revision  INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS plugins (
        collection TEXT NOT NULL,
        item_key    TEXT NOT NULL,
        position    INTEGER NOT NULL,
        payload     BLOB NOT NULL,
        revision    INTEGER NOT NULL,
        PRIMARY KEY (collection, item_key),
        UNIQUE (collection, position)
      );

      CREATE TABLE IF NOT EXISTS personas (
        item_key  TEXT PRIMARY KEY,
        position  INTEGER NOT NULL UNIQUE,
        payload   BLOB NOT NULL,
        revision  INTEGER NOT NULL
      );

      ${PLUGIN_STORAGE_TABLE_SQL};

      CREATE TABLE IF NOT EXISTS characters (
        character_id TEXT PRIMARY KEY,
        position     INTEGER NOT NULL UNIQUE,
        payload      BLOB NOT NULL,
        revision     INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS chats (
        character_id   TEXT NOT NULL,
        chat_id        TEXT NOT NULL,
        position       INTEGER NOT NULL,
        stub_payload   BLOB NOT NULL,
        content_payload BLOB NOT NULL,
        content_etag   TEXT NOT NULL,
        revision       INTEGER NOT NULL,
        PRIMARY KEY (character_id, chat_id),
        UNIQUE (character_id, position),
        FOREIGN KEY (character_id) REFERENCES characters(character_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS messages (
        character_id TEXT NOT NULL,
        chat_id      TEXT NOT NULL,
        message_key  TEXT NOT NULL,
        position     INTEGER NOT NULL,
        payload      BLOB NOT NULL,
        revision     INTEGER NOT NULL,
        payload_revision INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (character_id, chat_id, message_key),
        UNIQUE (character_id, chat_id, position),
        FOREIGN KEY (character_id, chat_id)
          REFERENCES chats(character_id, chat_id) ON DELETE CASCADE
      );
    `);

    if (!columnNames(db, 'messages').has('payload_revision')) {
        db.exec('ALTER TABLE messages ADD COLUMN payload_revision INTEGER NOT NULL DEFAULT 0');
        db.exec('UPDATE messages SET payload_revision = revision');
    }
    db.exec(`CREATE INDEX IF NOT EXISTS idx_messages_chat_payload_revision
      ON messages(character_id, chat_id, payload_revision)`);

    sql.run`
      INSERT OR IGNORE INTO data_state (id, revision, initialized, updated_at)
      VALUES (${STATE_ROW_ID}, 0, 0, ${Date.now()})
    `;

    const readState = () => sql.get`
      SELECT revision, initialized, updated_at, metadata_revision
      FROM data_state WHERE id = ${STATE_ROW_ID}
    `;
    // A separate counter so chat body commits cannot fail an unrelated metadata patch.
    const saveState = (revision, updatedAt, metadataChanged) => sql.run`
      UPDATE data_state
      SET revision = ${revision}, initialized = 1, updated_at = ${updatedAt},
          metadata_revision = metadata_revision + ${metadataChanged ? 1 : 0}
      WHERE id = ${STATE_ROW_ID}
    `;

    const insertRootField = (field, position, kind, collection, payload, revision) => sql.run`
      INSERT INTO root_fields (field_key, position, field_kind, collection, payload, revision)
      VALUES (${field}, ${position}, ${kind}, ${collection}, ${payload}, ${revision})
    `;
    const insertCharacter = (characterId, position, payload, revision) => sql.run`
      INSERT INTO characters (character_id, position, payload, revision)
      VALUES (${characterId}, ${position}, ${payload}, ${revision})
    `;
    const insertChat = (characterId, chatId, position, stub, content, etag, revision) => sql.run`
      INSERT INTO chats
        (character_id, chat_id, position, stub_payload, content_payload, content_etag, revision)
      VALUES (${characterId}, ${chatId}, ${position}, ${stub}, ${content}, ${etag}, ${revision})
    `;

    const deleteAllProjectionRows = () => db.exec(`
      DELETE FROM characters;
      DELETE FROM root_fields;
      DELETE FROM presets;
      DELETE FROM modules;
      DELETE FROM plugins;
      DELETE FROM personas;
      DELETE FROM plugin_storage WHERE namespace = 'includedInSave';
    `);

    function getState() {
        const row = readState();
        return {
            revision: row.revision,
            initialized: row.initialized === 1,
            updatedAt: row.updated_at,
            projectionEtag: `m${row.metadata_revision}`,
        };
    }

    function assertExpectedRevision(expectedRevision) {
        const state = getState();
        if (expectedRevision !== undefined && expectedRevision !== state.revision) {
            throw new AppDataConflictError('Database revision changed', {
                currentRevision: state.revision,
            });
        }
        return state;
    }

    function insertCollectionRows(tableKind, collection, value, revision) {
        const items = Array.isArray(value) ? value : [];
        const used = new Set();
        for (let position = 0; position < items.length; position++) {
            const item = items[position];
            const key = collectionItemKey(item, position, used);
            switch (tableKind) {
                case 'presets':
                    sql.run`
                        INSERT INTO presets (collection, item_key, position, payload, revision)
                        VALUES (${collection}, ${key}, ${position}, ${encodeValue(item)}, ${revision})
                    `;
                    break;
                case 'modules':
                    sql.run`
                        INSERT INTO modules (item_key, position, payload, revision)
                        VALUES (${key}, ${position}, ${encodeValue(item)}, ${revision})
                    `;
                    break;
                case 'plugins':
                    sql.run`
                        INSERT INTO plugins (collection, item_key, position, payload, revision)
                        VALUES (${collection}, ${key}, ${position}, ${encodeValue(item)}, ${revision})
                    `;
                    break;
                case 'personas':
                    sql.run`
                        INSERT INTO personas (item_key, position, payload, revision)
                        VALUES (${key}, ${position}, ${encodeValue(item)}, ${revision})
                    `;
                    break;
                default:
                    throw new Error(`Unknown collection table kind: ${tableKind}`);
            }
        }
    }

    function insertPluginStorageRows(value, revision) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) return;
        for (const key of Object.keys(value)) {
            sql.run`
                INSERT INTO plugin_storage (namespace, storage_key, payload, revision)
                VALUES ('includedInSave', ${key}, ${encodeValue(value[key])}, ${revision})
            `;
        }
    }

    function insertCharacterRows(characters, revision) {
        for (let position = 0; position < characters.length; position++) {
            const character = characters[position];
            const characterId = character.chaId;
            insertCharacter(
                characterId,
                position,
                encodeValue(characterMetadata(character)),
                revision,
            );

            const chats = Array.isArray(character.chats) ? character.chats : [];
            for (let chatPosition = 0; chatPosition < chats.length; chatPosition++) {
                const chat = chats[chatPosition];
                const chatId = chat.id;
                const fullChat = {
                    ...chatContent(chat),
                    id: chatId,
                    message: Array.isArray(chat.message) ? chat.message : [],
                };
                ensureUniqueEntityIds(fullChat.message, crypto.randomUUID, 'chatId');
                const stub = chatMetadata(chat, chatId);
                const canonicalChat = mergeChatMetadata(stub, fullChat);
                insertChat(
                    characterId,
                    chatId,
                    chatPosition,
                    encodeValue(stub),
                    encodeValue(chatContent(fullChat)),
                    computeChatEtag(canonicalChat),
                    revision,
                );

                for (let messagePosition = 0; messagePosition < fullChat.message.length; messagePosition++) {
                    const message = fullChat.message[messagePosition];
                    sql.run`
                        INSERT INTO messages
                          (character_id, chat_id, message_key, position, payload, revision, payload_revision)
                        VALUES (${characterId}, ${chatId}, ${message.chatId}, ${messagePosition},
                            ${encodeValue(message)}, ${revision}, ${revision})
                    `;
                }
            }
        }
    }

    const replaceFromProjection = (value, options = {}) => withTransaction(db, () => {
        const projection = normalizedProjection(value, onTriggerCodeRemoved, ensureDatabaseIds);
        const state = assertExpectedRevision(options.expectedRevision);
        const revision = state.revision + 1;
        deleteAllProjectionRows();

        const keys = Object.keys(projection);
        if (!keys.includes('characters')) keys.unshift('characters');
        for (let position = 0; position < keys.length; position++) {
            const field = keys[position];
            const special = SPECIAL_ROOT_FIELDS.get(field);
            if (!special) {
                insertRootField(
                    field,
                    position,
                    'value',
                    null,
                    encodeValue(projection[field]),
                    revision,
                );
                continue;
            }

            insertRootField(
                field,
                position,
                special.kind,
                special.collection ?? null,
                null,
                revision,
            );
            if (special.kind === 'characters') {
                insertCharacterRows(projection.characters, revision);
            } else if (special.kind === 'plugin-storage') {
                insertPluginStorageRows(projection[field], revision);
            } else {
                insertCollectionRows(
                    special.kind,
                    special.collection ?? null,
                    projection[field],
                    revision,
                );
            }
        }

        const updatedAt = Date.now();
        saveState(revision, updatedAt, true);
        return { revision, updatedAt };
    });

    const pluginRows = collection => sql.all`
      SELECT payload FROM plugins WHERE collection = ${collection} ORDER BY position
    `;
    const rootPayload = field => sql.get`SELECT payload FROM root_fields WHERE field_key = ${field}`?.payload;
    const characterRows = () => sql.iterate`SELECT character_id, payload FROM characters ORDER BY position`;
    const chatRows = characterId => sql.iterate`
      SELECT chat_id, stub_payload, content_payload, content_etag
      FROM chats WHERE character_id = ${characterId} ORDER BY position
    `;

    function readCollection(kind, collection) {
        let rows;
        switch (kind) {
            case 'presets': rows = sql.all`
                SELECT payload FROM presets WHERE collection = ${collection} ORDER BY position
            `; break;
            case 'modules': rows = sql.all`SELECT payload FROM modules ORDER BY position`; break;
            case 'plugins': rows = pluginRows(collection); break;
            case 'personas': rows = sql.all`SELECT payload FROM personas ORDER BY position`; break;
            default: throw new Error(`Unknown collection kind: ${kind}`);
        }
        return rows.map(row => decodeValue(row.payload));
    }

    function readPluginStorage() {
        const result = {};
        for (const row of sql.all`
            SELECT storage_key, payload FROM plugin_storage WHERE namespace = 'includedInSave' ORDER BY rowid
        `) {
            Object.defineProperty(result, row.storage_key, {
                configurable: true,
                enumerable: true,
                writable: true,
                value: decodeValue(row.payload),
            });
        }
        return result;
    }

    function pluginStorageFootprint() {
        const ownerPayload = rootPayload('pluginStorageMeta');
        const ownerMeta = decodeValue(ownerPayload) ?? {};
        const installedPlugins = pluginRows('legacy')
            .map(row => decodeValue(row.payload));
        const v3Plugins = installedV3Plugins(installedPlugins);
        const bytesByPlugin = new Map(
            Array.from(v3Plugins.keys(), name => [name, 0]),
        );
        let totalBytes = 0;
        let unclassifiedBytes = 0;
        for (const row of sql.all`
            SELECT storage_key, LENGTH(payload) AS bytes
            FROM plugin_storage WHERE namespace = 'includedInSave' ORDER BY rowid
        `) {
            const bytes = Number(row.bytes ?? 0);
            totalBytes += bytes;
            const owner = classifiedPluginOwner(ownerMeta, row.storage_key, v3Plugins);
            if (owner !== null) {
                bytesByPlugin.set(owner, (bytesByPlugin.get(owner) ?? 0) + bytes);
            } else {
                unclassifiedBytes += bytes;
            }
        }
        return {
            totalBytes,
            unclassifiedBytes,
            plugins: Array.from(v3Plugins, ([name, plugin]) => ({
                name,
                displayName: typeof plugin.displayName === 'string'
                    ? plugin.displayName
                    : name,
                bytes: bytesByPlugin.get(name) ?? 0,
            })).sort((a, b) => b.bytes - a.bytes || a.displayName.localeCompare(b.displayName)),
        };
    }

    function getRootValue(field) {
        return decodeValue(rootPayload(field));
    }

    function readMessagePayloads(characterId, chatId, baseRevision) {
        const rows = baseRevision === undefined ? sql.all`
            SELECT payload FROM messages
            WHERE character_id = ${characterId} AND chat_id = ${chatId} ORDER BY position
        ` : sql.all`
            SELECT payload FROM messages
            WHERE character_id = ${characterId} AND chat_id = ${chatId} AND payload_revision > ${baseRevision}
            ORDER BY position
        `;
        return rows.map(row => toBuffer(row.payload));
    }

    function readMessages(characterId, chatId) {
        return readMessagePayloads(characterId, chatId).map(decodeValue);
    }

    function assembleChat(row, characterId, includeMessages) {
        return includeMessages
            ? assembleChatBody(row, readMessages(characterId, row.chat_id))
            : decodeValue(row.stub_payload);
    }

    function assembleChatBody(row, message) {
        return mergeChatMetadata(decodeValue(row.stub_payload), {
            // Older rows can still carry stub metadata in the body.
            ...chatContent(decodeValue(row.content_payload)),
            id: row.chat_id,
            ...(message ? { message } : {}),
        });
    }

    const chatSync = revision => ({ revision, epoch: syncEpoch });

    function readCharacters(includeMessages) {
        return Array.from(characterRows(), row => ({
            ...characterMetadata(decodeValue(row.payload)),
            chaId: row.character_id,
            chats: Array.from(chatRows(row.character_id),
                chat => assembleChat(chat, row.character_id, includeMessages)),
        }));
    }

    function exportProjection(options = {}) {
        const includeMessages = options.includeMessages !== false;
        const result = {};
        for (const row of sql.all`
            SELECT field_key, field_kind, collection, payload
            FROM root_fields ORDER BY position
        `) {
            switch (row.field_kind) {
                case 'value':
                    result[row.field_key] = decodeValue(row.payload);
                    break;
                case 'characters':
                    result[row.field_key] = readCharacters(includeMessages);
                    break;
                case 'plugin-storage':
                    result[row.field_key] = readPluginStorage();
                    break;
                case 'presets':
                case 'modules':
                case 'plugins':
                case 'personas':
                    result[row.field_key] = readCollection(row.field_kind, row.collection);
                    break;
                default:
                    throw new Error(`Unknown root field kind: ${row.field_kind}`);
            }
        }
        if (!Object.hasOwn(result, 'characters')) result.characters = [];
        return result;
    }

    function exportFolderProjection() {
        return { characterOrder: getRootValue('characterOrder') ?? [], characters: readCharacters(false) };
    }

    // Only caller-owned candidates get usage flags; no text or ids leave the server.
    const scanContentReferences = (kind, candidates) => withTransaction(db, () => {
        validateReferenceCandidates(kind, candidates);
        const collector = createContentReferenceCollector(kind, kind === 'translation-cache'
            ? text => hashedStorageKey(llmTranslateCachePrefix, crypto.hash('sha256', text))
            : undefined);
        for (const row of characterRows()) {
            collector.addCharacter(decodeValue(row.payload));
            for (const chat of chatRows(row.character_id)) {
                collector.addChat(assembleChatBody(chat, iterateMessages(row.character_id, chat.chat_id)));
            }
        }
        return matchContentReferences(collector.result(), candidates);
    });

    function estimateProjectionBytes() {
        return Number(sql.get`
            SELECT
              (SELECT COALESCE(SUM(LENGTH(payload)), 0) FROM root_fields)
              + (SELECT COALESCE(SUM(LENGTH(payload)), 0) FROM presets)
              + (SELECT COALESCE(SUM(LENGTH(payload)), 0) FROM modules)
              + (SELECT COALESCE(SUM(LENGTH(payload)), 0) FROM plugins)
              + (SELECT COALESCE(SUM(LENGTH(payload)), 0) FROM personas)
              + (SELECT COALESCE(SUM(LENGTH(payload)), 0) FROM plugin_storage)
              + (SELECT COALESCE(SUM(LENGTH(payload)), 0) FROM characters)
              + (SELECT COALESCE(SUM(LENGTH(stub_payload) + LENGTH(content_payload)), 0)
                   FROM chats)
              + (SELECT COALESCE(SUM(LENGTH(payload)), 0) FROM messages)
              AS payload_bytes
        `?.payload_bytes ?? 0);
    }

    function listCharacterStorage() {
        return sql.all`
            SELECT
              character_id,
              payload,
              LENGTH(payload) AS card_bytes,
              COALESCE((
                SELECT SUM(LENGTH(chat.stub_payload) + LENGTH(chat.content_payload))
                FROM chats AS chat
                WHERE chat.character_id = character.character_id
              ), 0) + COALESCE((
                SELECT SUM(LENGTH(message.payload))
                FROM messages AS message
                WHERE message.character_id = character.character_id
              ), 0) AS chat_bytes
            FROM characters AS character
            ORDER BY position
        `.map(row => ({
            character: { ...characterMetadata(decodeValue(row.payload)), chaId: row.character_id },
            cardBytes: Number(row.card_bytes ?? 0),
            chatBytes: Number(row.chat_bytes ?? 0),
        }));
    }

    function listModuleStorage() {
        return sql.all`
            SELECT payload, LENGTH(payload) AS body_bytes
            FROM modules ORDER BY position
        `.map(row => ({
            module: decodeValue(row.payload),
            bodyBytes: Number(row.body_bytes ?? 0),
        }));
    }

    function clearSpecialRows(special) {
        switch (special.kind) {
            case 'characters':
                sql.run`DELETE FROM characters`;
                break;
            case 'presets':
                sql.run`
                    DELETE FROM presets WHERE collection = ${special.collection}
                `;
                break;
            case 'modules':
                sql.run`DELETE FROM modules`;
                break;
            case 'plugins':
                sql.run`
                    DELETE FROM plugins WHERE collection = ${special.collection}
                `;
                break;
            case 'personas':
                sql.run`DELETE FROM personas`;
                break;
            case 'plugin-storage':
                sql.run`DELETE FROM plugin_storage WHERE namespace = 'includedInSave'`;
                break;
            default:
                throw new Error(`Unknown root field kind: ${special.kind}`);
        }
    }

    // SQL identifiers come only from the fixed adapters below. Call inside the owning transaction.
    function createPayloadRowSync(table, keyColumn, scopeColumns = [], ordered = true, trackPayloadRevision = false) {
        const scopeWhere = scopeColumns.map(column => `${column} = ?`).join(' AND ');
        const where = scopeWhere ? `${scopeWhere} AND ` : '';
        const select = db.prepare(`SELECT ${keyColumn} AS item_key, payload${ordered ? ', position' : ''}
            FROM ${table}${scopeWhere ? ` WHERE ${scopeWhere}` : ''}`);
        const remove = db.prepare(`DELETE FROM ${table} WHERE ${where}${keyColumn} = ?`);
        const move = ordered ? db.prepare(`UPDATE ${table} SET position = ?
            WHERE ${where}${keyColumn} = ?`) : null;
        const updatePosition = ordered ? db.prepare(`UPDATE ${table} SET position = ?, revision = ?
            WHERE ${where}${keyColumn} = ?`) : null;
        const update = db.prepare(`UPDATE ${table} SET payload = ?, revision = ?${trackPayloadRevision ? ', payload_revision = ?' : ''}${ordered ? ', position = ?' : ''}
            WHERE ${where}${keyColumn} = ?`);
        const columns = [...scopeColumns, keyColumn, 'payload', 'revision', ...(trackPayloadRevision ? ['payload_revision'] : []), ...(ordered ? ['position'] : [])];
        const insert = db.prepare(`INSERT INTO ${table} (${columns.join(', ')})
            VALUES (${columns.map(() => '?').join(', ')})`);

        return (scope, items, revision, currentRows = select.all(...scope)) => {
            const currentById = new Map(currentRows.map(row => [row.item_key, row]));
            const desiredIds = new Set(items.map(item => item.key));
            let changed = false;
            for (const row of currentRows) {
                if (!desiredIds.has(row.item_key)) {
                    remove.run(...scope, row.item_key);
                    changed = true;
                }
            }
            // Vacate moved rows first so swaps never collide under UNIQUE(scope, position).
            if (ordered) {
                for (let index = 0; index < items.length; index++) {
                    const item = items[index];
                    const position = item.position ?? index;
                    const row = currentById.get(item.key);
                    if (row && row.position !== position) {
                        move.run(-row.position - 1, ...scope, row.item_key);
                    }
                }
            }
            for (let index = 0; index < items.length; index++) {
                const item = items[index];
                const position = item.position ?? index;
                const row = currentById.get(item.key);
                const payload = Object.hasOwn(item, 'value') ? encodeValue(item.value) : null;
                const order = ordered ? [position] : [];
                if (!row) {
                    insert.run(...scope, item.key, payload, revision,
                        ...(trackPayloadRevision ? [revision] : []), ...order);
                } else if (payload && !payload.equals(row.payload)) {
                    update.run(payload, revision, ...(trackPayloadRevision ? [revision] : []), ...order, ...scope, item.key);
                } else if (ordered && row.position !== position) {
                    updatePosition.run(position, revision, ...scope, item.key);
                } else continue;
                changed = true;
            }
            return changed;
        };
    }

    const payloadRowSync = {
        presets: createPayloadRowSync('presets', 'item_key', ['collection']),
        modules: createPayloadRowSync('modules', 'item_key'),
        plugins: createPayloadRowSync('plugins', 'item_key', ['collection']),
        personas: createPayloadRowSync('personas', 'item_key'),
        'plugin-storage': createPayloadRowSync('plugin_storage', 'storage_key', ['namespace'], false),
        messages: createPayloadRowSync('messages', 'message_key', ['character_id', 'chat_id'], true, true),
    };

    function keyedItems(value, itemKey) {
        const used = new Set();
        return (Array.isArray(value) ? value : []).map((item, position) => ({
            key: itemKey(item, position, used), value: item,
        }));
    }

    function syncSpecialRows(special, value, revision) {
        const items = special.kind === 'plugin-storage'
            ? Object.entries(value && typeof value === 'object' && !Array.isArray(value) ? value : {})
                .map(([key, value]) => ({ key, value }))
            : keyedItems(value, collectionItemKey);
        const scope = special.kind === 'plugin-storage' ? ['includedInSave']
            : special.collection ? [special.collection] : [];
        payloadRowSync[special.kind](scope, items, revision);
    }

    function sameOrderedIds(currentRows, desiredItems, currentKey, desiredKey) {
        return currentRows.length === desiredItems.length
            && currentRows.every((row, index) => (
                currentKey(row) === desiredKey(desiredItems[index])
            ));
    }

    function syncChatRows(characterId, desiredChats, revision) {
        const currentRows = sql.all`
            SELECT chat_id, position, stub_payload, content_payload, content_etag, revision
            FROM chats WHERE character_id = ${characterId} ORDER BY position
        `;
        const currentById = new Map(currentRows.map(row => [row.chat_id, row]));
        const desiredIds = new Set(desiredChats.map(chat => chat.id));
        const orderChanged = !sameOrderedIds(
            currentRows,
            desiredChats,
            row => row.chat_id,
            chat => chat.id,
        );

        if (orderChanged && currentRows.length > 0) {
            sql.run`
                UPDATE chats SET position = -position - 1 WHERE character_id = ${characterId}
            `;
        }
        for (const row of currentRows) {
            if (!desiredIds.has(row.chat_id)) {
                sql.run`
                    DELETE FROM chats WHERE character_id = ${characterId} AND chat_id = ${row.chat_id}
                `;
            }
        }

        for (let position = 0; position < desiredChats.length; position++) {
            const stub = desiredChats[position];
            const currentRow = currentById.get(stub.id);
            if (!currentRow) {
                const content = { id: stub.id, message: [] };
                const canonical = mergeChatMetadata(stub, content);
                insertChat(
                    characterId,
                    stub.id,
                    position,
                    encodeValue(stub),
                    encodeValue(chatContent(content)),
                    computeChatEtag(canonical),
                    revision,
                );
                continue;
            }

            const stubChanged = !encodedEqual(
                decodeValue(currentRow.stub_payload),
                stub,
            );
            const positionChanged = currentRow.position !== position;
            if (!stubChanged && !positionChanged && !orderChanged) continue;

            let content = decodeValue(currentRow.content_payload);
            let etag = currentRow.content_etag;
            if (stubChanged) {
                const currentFullChat = assembleChat(currentRow, characterId, true);
                const reconciled = mergeChatMetadata(stub, currentFullChat);
                content = chatContent(reconciled);
                etag = computeChatEtag(reconciled);
            }
            sql.run`
                UPDATE chats
                SET position = ${position}, stub_payload = ${encodeValue(stub)},
                    content_payload = ${encodeValue(content)}, content_etag = ${etag},
                    revision = ${stubChanged || positionChanged ? revision : currentRow.revision}
                WHERE character_id = ${characterId} AND chat_id = ${stub.id}
            `;
        }
    }

    function syncCharacterRow(character, position, revision, currentRow) {
        const metadata = characterMetadata(character);
        if (!currentRow) {
            insertCharacter(character.chaId, position, encodeValue(metadata), revision);
        } else if (currentRow.position !== position || !encodedEqual(decodeValue(currentRow.payload), metadata)) {
            sql.run`UPDATE characters SET position = ${position}, payload = ${encodeValue(metadata)}, revision = ${revision}
                WHERE character_id = ${character.chaId}`;
        }
    }

    function getEntity(target) {
        entityKey(target);
        switch (target.kind) {
            case 'settings': return Object.fromEntries(sql.all`
                SELECT field_key, payload FROM root_fields WHERE field_kind = 'value' ORDER BY position
            `.map(row => [row.field_key, decodeValue(row.payload)]));
            case 'character-index': return sql.all`SELECT character_id AS chaId FROM characters ORDER BY position`;
            case 'character': {
                const row = sql.get`SELECT character_id, payload FROM characters WHERE character_id = ${target.id}`;
                return row ? {
                    ...characterMetadata(decodeValue(row.payload)), chaId: row.character_id,
                    chats: Array.from(chatRows(row.character_id), chat => assembleChat(chat, row.character_id, false)),
                } : undefined;
            }
            case 'collection': {
                if (!sql.get`SELECT 1 FROM root_fields WHERE field_key = ${target.field}`) return undefined;
                return readCollection(...collectionFields[target.field]);
            }
            case 'plugin-storage': return sql.get`SELECT 1 FROM root_fields WHERE field_key = 'pluginCustomStorage'`
                ? readPluginStorage() : undefined;
        }
    }

    function listEntityTargets() {
        return [
            { kind: 'settings' }, { kind: 'character-index' },
            ...sql.all`SELECT field_key, field_kind FROM root_fields WHERE field_kind NOT IN ('value', 'characters') ORDER BY position`
                .map(row => row.field_kind === 'plugin-storage' ? { kind: 'plugin-storage' } : { kind: 'collection', field: row.field_key }),
            ...sql.all`SELECT character_id FROM characters ORDER BY position`.map(row => ({ kind: 'character', id: row.character_id })),
        ];
    }

    const readEntities = targets => withTransaction(db, () => {
        const characters = targets ? null : new Map(readCharacters(false).map(character => [character.chaId, character]));
        return {
            ...getState(), entries: (targets ?? listEntityTargets()).map(target => ({
                target, value: characters && target.kind === 'character' ? characters.get(target.id) : getEntity(target),
            })),
        };
    });

    function* iterateEntities() {
        for (const target of listEntityTargets()) {
            if (target.kind !== 'character-index') yield { target, value: getEntity(target) };
        }
    }

    function writeRootEntity(field, value, revision) {
        const special = SPECIAL_ROOT_FIELDS.get(field);
        if (value === undefined) {
            if (special) clearSpecialRows(special);
            sql.run`DELETE FROM root_fields WHERE field_key = ${field}`;
            return;
        }
        const row = sql.get`SELECT position FROM root_fields WHERE field_key = ${field}`;
        const position = row?.position ?? sql.get`SELECT COALESCE(MAX(position) + 1, 0) AS n FROM root_fields`.n;
        sql.run`DELETE FROM root_fields WHERE field_key = ${field}`;
        insertRootField(field, position, special?.kind ?? 'value', special?.collection ?? null,
            special ? null : encodeValue(value), revision);
        if (special && special.kind !== 'characters') syncSpecialRows(special, value, revision);
    }

    const commitEntities = (updates, options = {}) => withTransaction(db, () => {
        const state = getState();
        if (options.initialize && (state.initialized || state.revision !== options.expectedRevision)) {
            throw new AppDataConflictError('Database is already initialized or changed', {
                currentRevision: state.revision, currentEtag: state.projectionEtag,
            });
        }
        const changed = updates.filter(({ target, value }) => !valuesEqual(getEntity(target), value));
        if (!changed.length && !options.initialize) return { ...state, changed: false, etag: state.projectionEtag };
        const revision = state.revision + 1;
        let bookmarksChanged = false;
        for (const { target, value: incoming } of changed) {
            const value = incoming === undefined ? undefined : normalizeJSON(incoming);
            switch (target.kind) {
                case 'settings': {
                    if (!value || typeof value !== 'object' || Array.isArray(value)
                        || Object.keys(value).some(field => SPECIAL_ROOT_FIELDS.has(field))) throw new TypeError('Invalid settings entity');
                    const previous = getEntity(target);
                    if (!valuesEqual(previous.bookmarkTags, value.bookmarkTags)) {
                        const ids = tags => new Set((Array.isArray(tags) ? tags : []).map(tag => tag?.id));
                        const nextIds = ids(value.bookmarkTags);
                        bookmarksChanged = bookmarkStore.removeTagBindings(
                            [...ids(previous.bookmarkTags)].filter(id => typeof id === 'string' && !nextIds.has(id))) > 0;
                    }
                    for (const field of new Set([...Object.keys(previous), ...Object.keys(value)])) {
                        if (!valuesEqual(previous[field], value[field])) writeRootEntity(field, value[field], revision);
                    }
                    break;
                }
                case 'collection': {
                    if (value !== undefined) {
                        if (!Array.isArray(value)) throw new TypeError('Expected a collection array');
                        assertUniqueEntityIds(value, collectionIdentity(target.field));
                        for (const removed of migrateDatabaseTriggers({ [target.field]: value })) onTriggerCodeRemoved?.(removed);
                    }
                    writeRootEntity(target.field, value, revision);
                    break;
                }
                case 'plugin-storage':
                    if (value !== undefined && (!value || typeof value !== 'object' || Array.isArray(value))) throw new TypeError('Invalid plugin storage');
                    writeRootEntity('pluginCustomStorage', value, revision);
                    break;
                case 'character': {
                    if (value === undefined) {
                        sql.run`DELETE FROM characters WHERE character_id = ${target.id}`;
                        break;
                    }
                    if (value.chaId !== target.id) throw new TypeError('Character must preserve its ID');
                    assertDatabaseIds({ characters: [value] });
                    for (const removed of migrateDatabaseTriggers({ characters: [value] })) onTriggerCodeRemoved?.(removed);
                    const row = sql.get`SELECT position, payload FROM characters WHERE character_id = ${target.id}`;
                    const position = row?.position ?? sql.get`SELECT COALESCE(MAX(position) + 1, 0) AS n FROM characters`.n;
                    syncCharacterRow(value, position, revision, row);
                    syncChatRows(target.id, (value.chats ?? []).map(chat => chatMetadata(chat, chat.id)), revision);
                    if (!sql.get`SELECT 1 FROM root_fields WHERE field_key = 'characters'`) writeRootEntity('characters', [], revision);
                    break;
                }
            }
        }
        const index = changed.find(({ target }) => target.kind === 'character-index');
        if (index) {
            const desired = index.value;
            assertDatabaseIds({ characters: desired });
            const current = getEntity(index.target);
            if (desired.length !== current.length || desired.some(({ chaId }) => !current.some(row => row.chaId === chaId))) {
                throw new TypeError('Character index must reference every existing character exactly once');
            }
            sql.run`UPDATE characters SET position = -position - 1`;
            desired.forEach(({ chaId }, position) => {
                sql.run`UPDATE characters SET position = ${position}, revision = ${revision} WHERE character_id = ${chaId}`;
            });
        }
        const updatedAt = Date.now();
        saveState(revision, updatedAt, true);
        if (changed.some(({ target }) => target.kind === 'character')) {
            bookmarksChanged = bookmarkStore.pruneMissingChats() > 0 || bookmarksChanged;
        }
        return { changed: true, revision, updatedAt, etag: getState().projectionEtag,
            ...(bookmarksChanged ? { bookmarksChanged: true } : {}) };
    });

    const chatRow = (characterId, chatId) => sql.get`
      SELECT chat_id, stub_payload, content_payload, content_etag, position, revision
      FROM chats WHERE character_id = ${characterId} AND chat_id = ${chatId}
    `;

    function* iterateMessages(characterId, chatId) {
        for (const row of sql.iterate`
            SELECT payload FROM messages WHERE character_id = ${characterId} AND chat_id = ${chatId} ORDER BY position
        `) yield decodeValue(row.payload);
    }

    function getChatProjection(characterId, chatId, field) {
        if (field === 'inlays') {
            if (!hasChat(characterId, chatId)) return undefined;
            return chatProjections.inlays({ message: iterateMessages(characterId, chatId) });
        }
        const row = sql.get`
            SELECT content_payload FROM chats WHERE character_id = ${characterId} AND chat_id = ${chatId}
        `;
        return row && chatProjections[field](decodeValue(row.content_payload));
    }

    function getChatState(characterId, chatId) {
        const read = readChat(characterId, chatId);
        if (!read) return undefined;
        const { messagePayloads, ...result } = read;
        result.chat.message = messagePayloads.map(decodeValue);
        return result;
    }

    function getChatReadBody(characterId, chatId, base) {
        const read = readChat(characterId, chatId, base);
        if (!read) return undefined;
        const { chat, messageIds, messagePayloads, ...result } = read;
        const wire = result.delta
            ? { chat, ...(messageIds ? { messageIds } : {}), messages: [] }
            : { ...chat, message: [] };
        return { ...result, body: encodeWithMessagePayloads(wire, messagePayloads) };
    }

    function getChatTailBody(characterId, chatId, count) {
        if (!chatRow(characterId, chatId)) return undefined;
        const { total } = sql.get`
            SELECT COUNT(*) AS total FROM messages WHERE character_id = ${characterId} AND chat_id = ${chatId}
        `;
        const payloads = sql.all`
            SELECT payload FROM messages
            WHERE character_id = ${characterId} AND chat_id = ${chatId} ORDER BY position DESC LIMIT ${count}
        `.map(message => toBuffer(message.payload)).reverse();
        return {
            offset: total - payloads.length,
            body: encodeWithMessagePayloads({ message: [] }, payloads),
        };
    }

    function readChat(characterId, chatId, base) {
        const row = chatRow(characterId, chatId);
        if (!row) return undefined;
        const baseRevision = base?.revision;
        const canDelta = base?.epoch === syncEpoch
            && Number.isSafeInteger(baseRevision)
            && baseRevision >= 0 && baseRevision <= row.revision;
        const result = {
            chat: assembleChatBody(row),
            etag: row.content_etag,
            sync: chatSync(row.revision),
            ...(canDelta ? { delta: true } : {}),
            messagePayloads: readMessagePayloads(characterId, chatId, canDelta ? baseRevision : undefined),
        };
        if (canDelta && baseRevision !== row.revision) {
            result.messageIds = sql.all`
                SELECT message_key FROM messages
                WHERE character_id = ${characterId} AND chat_id = ${chatId}
                ORDER BY position
            `.map(message => message.message_key);
        }
        return result;
    }

    function hasChatMessage(characterId, chatId, messageId) {
        return Boolean(sql.get`
            SELECT 1 FROM messages
            WHERE character_id = ${characterId} AND chat_id = ${chatId} AND message_key = ${messageId}
        `);
    }

    function finishChatCommit(characterId, chatId, result, bookmarks) {
        if (bookmarks) bookmarkStore.replaceChatEntries(characterId, chatId, bookmarks);
        const pruned = bookmarkStore.pruneChatMessages(characterId, chatId);
        return { ...result, ...(bookmarks || pruned ? { bookmarksChanged: true } : {}) };
    }

    function sparseDeltaPlan(changes) {
        if (!Array.isArray(changes)) return undefined;
        const messageIds = new Set();
        let needsMessageOrder = false;
        for (const change of changes) {
            if (!Array.isArray(change?.path)) return undefined;
            const path = change.path;
            if (path.length === 0) return undefined;
            if (path[0] !== 'message') continue;
            if (change.kind === 'order') {
                if (path.length !== 1 || change.identity !== 'chatId') return undefined;
                needsMessageOrder = true;
                continue;
            }
            const target = path[1];
            if (!target || typeof target !== 'object' || target.key !== 'chatId'
                || typeof target.value !== 'string' || path.length !== 2) return undefined;
            messageIds.add(target.value);
            if (!change.before?.exists || !change.after?.exists) {
                needsMessageOrder = true;
            }
        }
        return { messageIds, needsMessageOrder };
    }

    const commitChatDelta = (characterId, chatId, changes, expectedEtag = undefined) => withTransaction(db, () => {
        if (!characterId || !chatId) throw new TypeError('characterId and chatId are required');
        const plan = sparseDeltaPlan(changes);
        const state = getState();
        const currentRow = chatRow(characterId, chatId);
        // A generation snapshot was reconstructed before this transaction acquired the writer.
        if (expectedEtag !== undefined && expectedEtag !== currentRow?.content_etag) {
            throw new AppDataConflictError('Chat content changed', {
                currentRevision: state.revision,
                currentEtag: currentRow?.content_etag ?? MISSING_CHAT_ETAG,
            });
        }
        if (!plan) {
            const current = currentRow ? assembleChat(currentRow, characterId, true) : undefined;
            const etag = currentRow?.content_etag ?? MISSING_CHAT_ETAG;
            const candidate = applyChatChanges(current, changes, etag);
            return commitChat(characterId, chatId, candidate, etag);
        }
        if (!currentRow) {
            throw new CanonicalChatCommitError(404, 'Target chat not found');
        }
        const currentMetadata = assembleChatBody(currentRow);
        let orderedRows;
        if (plan.needsMessageOrder) {
            orderedRows = sql.all`
                SELECT message_key, position FROM messages
                WHERE character_id = ${characterId} AND chat_id = ${chatId}
                ORDER BY position
            `;
        }

        const currentMessageRows = new Map();
        for (const messageId of plan.messageIds) {
            const row = sql.get`
                SELECT position, payload FROM messages
                WHERE character_id = ${characterId} AND chat_id = ${chatId}
                    AND message_key = ${messageId}
            `;
            if (row) currentMessageRows.set(messageId, {
                position: row.position,
                payload: toBuffer(row.payload),
                value: decodeValue(row.payload),
            });
        }

        const message = plan.needsMessageOrder
            ? orderedRows.map(({ message_key }) => currentMessageRows.get(message_key)?.value
                ?? { chatId: message_key })
            : Array.from(currentMessageRows.values())
                .sort((left, right) => left.position - right.position)
                .map(row => row.value);
        const candidate = normalizeJSON(applyChatChanges({ ...currentMetadata, message }, changes, currentRow.content_etag));
        const bookmarks = prepareChatCommit(candidate, chatId, {
            getMessage: messageId => {
                if (plan.messageIds.has(messageId)) return candidate.message.find(message => message.chatId === messageId);
                const row = sql.get`SELECT payload FROM messages WHERE character_id = ${characterId}
                    AND chat_id = ${chatId} AND message_key = ${messageId}`;
                return row ? decodeValue(row.payload) : undefined;
            },
        });

        const nextContent = chatContent(candidate);
        const currentContent = chatContent(decodeValue(currentRow.content_payload));
        const contentChanged = !encodedEqual(currentContent, nextContent);
        const revision = state.revision + 1;
        const rows = orderedRows
            ? orderedRows.map(row => ({ item_key: row.message_key, position: row.position,
                payload: currentMessageRows.get(row.message_key)?.payload }))
            : Array.from(currentMessageRows, ([item_key, row]) => ({ item_key, ...row }));
        const items = candidate.message.map((item, index) => ({
            key: item.chatId,
            position: plan.needsMessageOrder ? index : currentMessageRows.get(item.chatId).position,
            ...(plan.messageIds.has(item.chatId) ? { value: item } : {}),
        }));
        const messagesChanged = payloadRowSync.messages([characterId, chatId], items, revision, rows);
        if (!contentChanged && !messagesChanged) {
            return finishChatCommit(characterId, chatId, {
                etag: currentRow.content_etag,
                revision: state.revision,
                updatedAt: state.updatedAt,
                changed: false,
                projectionChanged: false,
            }, bookmarks);
        }

        const etag = `r${revision}-${crypto.randomUUID()}`;
        sql.run`
            UPDATE chats SET content_payload = ${contentChanged ? encodeValue(nextContent) : currentRow.content_payload},
                content_etag = ${etag}, revision = ${revision}
            WHERE character_id = ${characterId} AND chat_id = ${chatId}
        `;
        const updatedAt = Date.now();
        saveState(revision, updatedAt, false);
        return finishChatCommit(characterId, chatId, {
            etag, revision, updatedAt, changed: true, projectionChanged: false,
        }, bookmarks);
    });

    function hasChat(characterId, chatId) {
        return Boolean(sql.get`SELECT 1 FROM chats WHERE character_id = ${characterId} AND chat_id = ${chatId}`);
    }

    const commitChat = (characterId, chatId, incoming, expectedEtag) => withTransaction(db, () => {
        if (!characterId || !chatId) throw new TypeError('characterId and chatId are required');
        const state = getState();
        const currentRow = chatRow(characterId, chatId);
        const currentEtag = currentRow?.content_etag ?? MISSING_CHAT_ETAG;
        if ((currentRow && !expectedEtag) || (expectedEtag && expectedEtag !== currentEtag)) {
            throw new AppDataConflictError('Chat content changed', {
                currentRevision: state.revision,
                currentEtag,
            });
        }
        if (!sql.get`
            SELECT 1 AS found FROM characters WHERE character_id = ${characterId}
        `) {
            throw new Error(`Character does not exist: ${characterId}`);
        }

        const revision = state.revision + 1;
        const normalized = normalizeJSON(incoming ?? {});
        const bookmarks = prepareChatCommit(normalized, chatId);
        const messages = normalized.message;
        let stub;
        if (currentRow) {
            stub = decodeValue(currentRow.stub_payload);
        } else {
            stub = chatMetadata(normalized, chatId);
        }
        const content = { ...chatContent(normalized), id: chatId, message: messages };
        const canonical = mergeChatMetadata(stub, content);
        const etag = computeChatEtag(canonical);

        if (currentRow && encodedEqual(assembleChat(currentRow, characterId, true), canonical)) {
            return finishChatCommit(characterId, chatId, {
                chat: canonical,
                etag: currentEtag,
                revision: state.revision,
                updatedAt: state.updatedAt,
                changed: false,
                projectionChanged: false,
            }, bookmarks);
        }

        if (currentRow) {
            sql.run`
                UPDATE chats
                SET content_payload = ${encodeValue(chatContent(content))}, content_etag = ${etag}, revision = ${revision}
                WHERE character_id = ${characterId} AND chat_id = ${chatId}
            `;
        } else {
            insertChat(
                characterId,
                chatId,
                sql.get`
                    SELECT COALESCE(MAX(position) + 1, 0) AS position
                    FROM chats WHERE character_id = ${characterId}
                `.position,
                encodeValue(stub),
                encodeValue(chatContent(content)),
                etag,
                revision,
            );
        }
        payloadRowSync.messages(
            [characterId, chatId],
            messages.map(message => ({ key: message.chatId, value: message })),
            revision,
        );
        const updatedAt = Date.now();
        saveState(revision, updatedAt, !currentRow);
        return finishChatCommit(characterId, chatId, {
            chat: canonical, etag, revision, updatedAt, changed: true,
            projectionChanged: !currentRow,
        }, bookmarks);
    });

    const replaceSnapshot = snapshot => withTransaction(db, () => {
        ensureDatabaseIds(snapshot.root);
        ensureDatabaseIds({ characters: snapshot.characters });
        for (const [field] of Object.entries(collectionFields)) {
            const items = snapshot.root[field];
            if (Array.isArray(items) && collectionIdentity(field) === 'id') ensureUniqueEntityIds(items);
        }
        const desired = [
            ...databaseToEntities(snapshot.root).filter(({ target }) => target.kind !== 'character-index'),
            { target: { kind: 'character-index' }, value: snapshot.characters.map(({ chaId }) => ({ chaId })) },
            ...snapshot.characters.map(character => ({ target: { kind: 'character', id: character.chaId }, value: character })),
        ];
        const byKey = new Map(desired.map(entry => [entityKey(entry.target), entry]));
        const updates = listEntityTargets().filter(target => !byKey.has(entityKey(target)))
            .map(target => ({ target, value: undefined }));
        commitEntities([...updates, ...desired]);
        for (const character of snapshot.characters) {
            for (const chat of character.chats ?? []) {
                chat.message ??= [];
                ensureUniqueEntityIds(chat.message, undefined, 'chatId');
                const current = getChatState(character.chaId, chat.id);
                commitChat(character.chaId, chat.id, chat, current?.etag);
            }
        }
    });

    function assertPluginStorageNamespace(namespace) {
        if (namespace !== 'localStorage' && namespace !== 'localForage') {
            throw new TypeError(`Unsupported plugin storage namespace: ${namespace}`);
        }
    }

    function getPluginStorage(namespace, key) {
        assertPluginStorageNamespace(namespace);
        return toBuffer(sql.get`
            SELECT payload FROM plugin_storage WHERE namespace = ${namespace} AND storage_key = ${key}
        `?.payload) ?? null;
    }

    function listPluginStorage(namespace) {
        assertPluginStorageNamespace(namespace);
        return sql.all`
            SELECT storage_key AS key, owner FROM plugin_storage WHERE namespace = ${namespace} ORDER BY rowid
        `.map(({ key, owner }) => ({
            key, ...(owner ? { owner } : {}),
        }));
    }

    function writePluginStorage(namespace, key, value, owner, options = {}) {
        assertPluginStorageNamespace(namespace);
        if (typeof key !== 'string' || !(value instanceof Uint8Array)
            || (owner !== undefined && typeof owner !== 'string')) {
            throw new TypeError('Invalid plugin storage entry');
        }
        owner ||= null;
        if (options.ifAbsent) {
            sql.run`
              INSERT OR IGNORE INTO plugin_storage (namespace, storage_key, payload, revision, owner)
              VALUES (${namespace}, ${key}, ${value}, 1, ${owner})
            `;
        } else {
            sql.run`
              INSERT INTO plugin_storage (namespace, storage_key, payload, revision, owner)
              VALUES (${namespace}, ${key}, ${value}, 1, ${owner})
              ON CONFLICT (namespace, storage_key) DO UPDATE SET
                payload = excluded.payload, revision = plugin_storage.revision + 1,
                owner = COALESCE(excluded.owner, plugin_storage.owner)
            `;
        }
    }

    function removePluginStorage(namespace, key) {
        assertPluginStorageNamespace(namespace);
        sql.run`
            DELETE FROM plugin_storage WHERE namespace = ${namespace} AND storage_key = ${key}
        `;
    }

    function clearPluginStorage(namespace) {
        assertPluginStorageNamespace(namespace);
        sql.run`DELETE FROM plugin_storage WHERE namespace = ${namespace}`;
    }

    function* exportPluginStorage() {
        for (const row of sql.iterate`
            SELECT namespace, storage_key AS key, payload AS value, owner
            FROM plugin_storage WHERE namespace != 'includedInSave' ORDER BY rowid
        `) yield { ...row, value: toBuffer(row.value) };
    }

    const replacePluginStorage = entries => withTransaction(db, () => {
        clearPluginStorage('localStorage');
        clearPluginStorage('localForage');
        for (const { namespace, key, value, owner } of entries) {
            writePluginStorage(namespace, key, value, owner ?? undefined);
        }
    });

    const importPluginStorage = (namespace, entries) => withTransaction(db, () => {
        for (const { key, value, owner } of entries) {
            writePluginStorage(namespace, key, value, owner, { ifAbsent: true });
        }
    });

    migrateLegacyPluginStorage(db, writePluginStorage);

    return {
        getEntity,
        listEntityTargets,
        readEntities,
        iterateEntities,
        commitEntities,
        replaceSnapshot,
        transaction: operation => withTransaction(db, operation),
        commitChat,
        commitChatDelta,
        estimateProjectionBytes,
        exportProjection,
        exportFolderProjection,
        getChatState,
        getChatReadBody,
        getChatProjection,
        getChatTailBody,
        hasChatMessage,
        getRootValue,
        getState,
        hasChat,
        listCharacterStorage,
        listModuleStorage,
        getPluginStorage,
        listPluginStorage,
        writePluginStorage,
        removePluginStorage,
        clearPluginStorage,
        exportPluginStorage,
        replacePluginStorage,
        importPluginStorage,
        pluginStorageFootprint,
        replaceFromProjection,
        scanContentReferences,
    };
}

export {
    AppDataConflictError,
    createAppDataStore,
};
