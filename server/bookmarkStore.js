import { withTransaction } from './sqlite.js';
const LEGACY_MIGRATION_KEY = 'legacy-chat-bookmarks-v1';

function normalizePreview(value, messageId) {
    const compact = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
    if (!compact) return messageId;
    return compact.length > 50 ? `${compact.slice(0, 50)}…` : compact;
}
function normalizeTagIds(value) {
    return [...new Set((Array.isArray(value) ? value : [])
        .filter(id => typeof id === 'string').map(id => id.trim()).filter(Boolean))];
}
function readChatCompatibility(chat, options = {}) {
    if (!chat || typeof chat !== 'object') return null;
    const includeTagData = options.includeTagData !== false;
    const present = ['bookmarks', 'bookmarkNames'].some(key =>
        Object.prototype.hasOwnProperty.call(chat, key))
        || (includeTagData && Object.prototype.hasOwnProperty.call(chat, 'bookmarkTagIds'));
    if (!present) return null;
    const messages = new Map((Array.isArray(chat.message) ? chat.message : [])
        .filter(message => typeof message?.chatId === 'string' && message.chatId)
        .map(message => [message.chatId, message]));
    const getMessage = options.getMessage ?? (messageId => messages.get(messageId));
    const seen = new Set();
    return (Array.isArray(chat.bookmarks) ? chat.bookmarks : []).flatMap(messageId => {
        if (typeof messageId !== 'string' || !messageId || seen.has(messageId)) return [];
        const message = getMessage(messageId);
        if (!message) return [];
        seen.add(messageId);
        return [{
            messageId,
            customName: typeof chat.bookmarkNames?.[messageId] === 'string'
                && chat.bookmarkNames[messageId] ? chat.bookmarkNames[messageId] : null,
            preview: normalizePreview(message.data, messageId),
            tagIds: includeTagData ? normalizeTagIds(chat.bookmarkTagIds?.[messageId]) : [],
        }];
    });
}
function stripChatCompatibility(chat) {
    if (!chat || typeof chat !== 'object') return false;
    let changed = false;
    for (const key of ['bookmarks', 'bookmarkNames', 'bookmarkTagIds']) {
        if (Object.prototype.hasOwnProperty.call(chat, key)) {
            delete chat[key];
            changed = true;
        }
    }
    return changed;
}

function createBookmarkStore(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS bookmark_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS bookmarks (
            character_id TEXT NOT NULL, chat_id TEXT NOT NULL, message_id TEXT NOT NULL,
            sort_order INTEGER NOT NULL, custom_name TEXT, preview TEXT NOT NULL,
            PRIMARY KEY (character_id, chat_id, message_id)
        );
        CREATE TABLE IF NOT EXISTS bookmark_tag_bindings (
            character_id TEXT NOT NULL, chat_id TEXT NOT NULL, message_id TEXT NOT NULL,
            tag_id TEXT NOT NULL,
            PRIMARY KEY (character_id, chat_id, message_id, tag_id)
        );
        CREATE TABLE IF NOT EXISTS bookmark_snapshots (
            snapshot_key TEXT PRIMARY KEY, catalog_json TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_bookmarks_chat
            ON bookmarks(character_id, chat_id, sort_order);
        CREATE INDEX IF NOT EXISTS idx_bookmark_tag_bindings_tag
            ON bookmark_tag_bindings(tag_id);
    `);
    const sql = db.createTagStore();
    const toEntry = row => row && {
        characterId: row.character_id, chatId: row.chat_id, messageId: row.message_id,
        customName: row.custom_name, preview: row.preview, sortOrder: row.sort_order,
    };
    const meta = name => sql.get`SELECT value FROM bookmark_meta WHERE key = ${name}`?.value;
    const setMeta = (name, value) => sql.run`
        INSERT INTO bookmark_meta(key, value) VALUES (${name}, ${value})
        ON CONFLICT(key) DO UPDATE SET value = excluded.value`;
    const getEntry = ({ characterId, chatId, messageId }) => toEntry(sql.get`
        SELECT * FROM bookmarks
        WHERE character_id = ${characterId} AND chat_id = ${chatId} AND message_id = ${messageId}`);
    const putEntry = ({ characterId, chatId, messageId }, sortOrder, customName, preview) => sql.run`
        INSERT INTO bookmarks(character_id, chat_id, message_id, sort_order, custom_name, preview)
        VALUES (${characterId}, ${chatId}, ${messageId}, ${sortOrder}, ${customName}, ${preview})
        ON CONFLICT(character_id, chat_id, message_id) DO UPDATE SET
            sort_order = excluded.sort_order, custom_name = excluded.custom_name, preview = excluded.preview`;
    const deleteBindings = ({ characterId, chatId, messageId }) => sql.run`
        DELETE FROM bookmark_tag_bindings
        WHERE character_id = ${characterId} AND chat_id = ${chatId} AND message_id = ${messageId}`;
    function removeEntry(entry) {
        deleteBindings(entry);
        return sql.run`
            DELETE FROM bookmarks WHERE character_id = ${entry.characterId}
                AND chat_id = ${entry.chatId} AND message_id = ${entry.messageId}`.changes;
    }
    const clearAll = () => db.exec('DELETE FROM bookmark_tag_bindings; DELETE FROM bookmarks');
    const snapshotCatalog = snapshotKey =>
        sql.get`SELECT catalog_json FROM bookmark_snapshots WHERE snapshot_key = ${snapshotKey}`?.catalog_json;

    const key = row => `${row.characterId}\0${row.chatId}\0${row.messageId}`;
    const revision = () => Number(meta('revision') ?? 0) || 0;
    const bump = () => setMeta('revision', String(revision() + 1));
    function withTags(rows, bindings) {
        const entries = rows.map(row => ({ ...toEntry(row), tagIds: [] }));
        const map = new Map(entries.map(entry => [key(entry), entry]));
        bindings.forEach(binding => map.get(key(toEntry(binding)))?.tagIds.push(binding.tag_id));
        return entries;
    }
    const chatRows = (characterId, chatId) => withTags(
        sql.all`SELECT * FROM bookmarks WHERE character_id = ${characterId} AND chat_id = ${chatId}
            ORDER BY sort_order, rowid`,
        sql.all`SELECT * FROM bookmark_tag_bindings WHERE character_id = ${characterId} AND chat_id = ${chatId}
            ORDER BY rowid`,
    );
    const allRows = () => withTags(
        sql.all`SELECT * FROM bookmarks ORDER BY rowid`,
        sql.all`SELECT * FROM bookmark_tag_bindings ORDER BY rowid`,
    );
    function catalog() {
        return {
            revision: revision(),
            entries: allRows().map(row => ({
                ...row, name: row.customName || row.preview || row.messageId,
            })),
        };
    }
    function replaceBindings(entry, ids) {
        deleteBindings(entry);
        normalizeTagIds(ids).forEach(id => sql.run`
            INSERT OR IGNORE INTO bookmark_tag_bindings (character_id, chat_id, message_id, tag_id)
            VALUES (${entry.characterId}, ${entry.chatId}, ${entry.messageId}, ${id})`);
    }
    function upsertBookmarkEntry(entry) {
        if (!entry?.characterId || !entry.chatId || !entry.messageId) return false;
        withTransaction(db, () => {
            const sortOrder = getEntry(entry)?.sortOrder
                ?? sql.get`SELECT COALESCE(MAX(sort_order) + 1, 0) AS next FROM bookmarks`.next;
            putEntry(entry, sortOrder, entry.name || null, normalizePreview(entry.preview, entry.messageId));
            replaceBindings(entry, entry.tagIds);
            bump();
        });
        return true;
    }
    const patchBookmarkEntry = (target, patch) => withTransaction(db, () => {
        patch ??= {};
        const row = getEntry(target);
        if (!row) return false;
        putEntry(row, row.sortOrder,
            Object.hasOwn(patch, 'name') ? patch.name || null : row.customName, row.preview);
        if (Object.hasOwn(patch, 'tagIds')) replaceBindings(row, patch.tagIds);
        bump(); return true;
    });
    const removeBookmarkEntry = target => Boolean(target?.characterId && target.chatId
        && target.messageId && withTransaction(db, () => {
            const changed = removeEntry(target) > 0;
            if (changed) bump();
            return changed;
        }));
    const removeTagBindings = tagIds => withTransaction(db, () => {
        let removed = 0;
        for (const id of tagIds) {
            removed += sql.run`DELETE FROM bookmark_tag_bindings WHERE tag_id = ${id}`.changes;
        }
        if (removed) bump();
        return removed;
    });
    function compatibilityForTargets(targets) {
        const entries = [];
        (Array.isArray(targets) ? targets : []).forEach(target => {
            if (!target?.characterId || !target.chatId) return;
            const rows = chatRows(target.characterId, target.chatId);
            const bookmarkNames = {};
            const bookmarkTagIds = {};
            rows.forEach(row => {
                if (row.customName) bookmarkNames[row.messageId] = row.customName;
                if (row.tagIds.length) bookmarkTagIds[row.messageId] = row.tagIds;
            });
            entries.push({ characterId: target.characterId, chatId: target.chatId, data: {
                bookmarks: rows.map(row => row.messageId),
                ...(Object.keys(bookmarkNames).length ? { bookmarkNames } : {}),
                ...(Object.keys(bookmarkTagIds).length ? { bookmarkTagIds } : {}),
            } });
        });
        return { entries };
    }
    function projectDatabaseCompatibility(database) {
        if (!database || typeof database !== 'object') return database;
        const byChat = new Map();
        allRows().forEach(row => {
            const id = `${row.characterId}\0${row.chatId}`;
            byChat.set(id, [...(byChat.get(id) ?? []), row]);
        });
        (Array.isArray(database.characters) ? database.characters : []).forEach(character =>
            (Array.isArray(character?.chats) ? character.chats : []).forEach(chat => {
                stripChatCompatibility(chat);
                const rows = byChat.get(`${character.chaId}\0${chat.id}`) ?? [];
                if (!rows.length) return;
                chat.bookmarks = rows.map(row => row.messageId);
                const names = {}, tagIds = {};
                rows.forEach(row => {
                    if (row.customName) names[row.messageId] = row.customName;
                    const ids = normalizeTagIds(row.tagIds);
                    if (ids.length) tagIds[row.messageId] = ids;
                });
                if (Object.keys(names).length) chat.bookmarkNames = names;
                if (Object.keys(tagIds).length) chat.bookmarkTagIds = tagIds;
            }));
        return database;
    }
    const pruneEntries = remove => withTransaction(db, () => {
        const removed = remove().changes;
        if (removed) {
            sql.run`DELETE FROM bookmark_tag_bindings AS binding WHERE NOT EXISTS (
                SELECT 1 FROM bookmarks WHERE character_id = binding.character_id
                    AND chat_id = binding.chat_id AND message_id = binding.message_id)`;
            bump();
        }
        return removed;
    });
    const pruneMissingChats = () => pruneEntries(() => sql.run`
        DELETE FROM bookmarks WHERE NOT EXISTS (
            SELECT 1 FROM chats WHERE character_id = bookmarks.character_id AND chat_id = bookmarks.chat_id)`);
    const pruneChatMessages = (characterId, chatId) => pruneEntries(() => sql.run`
        DELETE FROM bookmarks WHERE character_id = ${characterId} AND chat_id = ${chatId} AND NOT EXISTS (
            SELECT 1 FROM messages WHERE character_id = bookmarks.character_id
                AND chat_id = bookmarks.chat_id AND message_key = bookmarks.message_id)`);
    function stripDatabaseCompatibility(database) {
        let changed = false;
        (Array.isArray(database?.characters) ? database.characters : []).forEach(character =>
            (Array.isArray(character?.chats) ? character.chats : []).forEach(chat => {
                changed = stripChatCompatibility(chat) || changed;
            }));
        return changed;
    }
    function putChatEntries(characterId, chatId, rows) {
        sql.run`DELETE FROM bookmark_tag_bindings WHERE character_id = ${characterId} AND chat_id = ${chatId}`;
        sql.run`DELETE FROM bookmarks WHERE character_id = ${characterId} AND chat_id = ${chatId}`;
        rows.forEach((row, i) => {
            const entry = { characterId, chatId, messageId: row.messageId };
            putEntry(entry, i, row.customName, row.preview);
            replaceBindings(entry, row.tagIds);
        });
    }
    const replaceChatEntries = (characterId, chatId, rows) => withTransaction(db, () => {
        putChatEntries(characterId, chatId, rows);
        bump();
    });
    function ingest(database, { includeTagData = false } = {}) {
        let importedChats = 0;
        (Array.isArray(database?.characters) ? database.characters : []).forEach(character =>
            (Array.isArray(character?.chats) ? character.chats : []).forEach(chat => {
                const rows = readChatCompatibility(chat, { includeTagData });
                if (!character?.chaId || !chat?.id || !rows) return;
                putChatEntries(character.chaId, chat.id, rows);
                importedChats++;
            }));
        return importedChats;
    }
    const migrateLegacyRecords = records => withTransaction(db, () => {
        const complete = meta(LEGACY_MIGRATION_KEY) === '1';
        let changed = false;
        for (const database of records) {
            if (!complete) ingest(database);
            changed = stripDatabaseCompatibility(database) || changed;
        }
        if (!complete) {
            setMeta(LEGACY_MIGRATION_KEY, '1');
            bump();
        }
        return { changed, migrated: !complete };
    });
    const replaceDatabaseRecords = records => withTransaction(db, () => {
        clearAll();
        let importedChats = 0;
        let changed = false;
        for (const database of records) {
            importedChats += ingest(database, { includeTagData: true });
            changed = stripDatabaseCompatibility(database) || changed;
        }
        setMeta(LEGACY_MIGRATION_KEY, '1'); bump();
        return { changed, migrated: true, importedChats };
    });
    const replaceDatabaseCompatibility = database => replaceDatabaseRecords([database]);
    const replaceCatalog = value => withTransaction(db, () => {
        clearAll();
        (Array.isArray(value?.entries) ? value.entries : []).forEach((row, i) => {
            if (!row?.characterId || !row.chatId || !row.messageId) return;
            putEntry(row, Number.isFinite(row.sortOrder) ? row.sortOrder : i,
                typeof row.customName === 'string' && row.customName ? row.customName : null,
                normalizePreview(row.preview, row.messageId));
            replaceBindings(row, row.tagIds);
        });
        bump();
    });
    // Tag names moved to the database root; the startup migration takes the old table's rows once.
    function takeLegacyTags() {
        if (!sql.get`SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = 'bookmark_tags'`) return [];
        const tags = sql.all`SELECT id, name FROM bookmark_tags ORDER BY sort_order, rowid`;
        db.exec('DROP TABLE bookmark_tags');
        return tags;
    }
    function getSnapshotCatalog(key) {
        const value = snapshotCatalog(key);
        try { return value ? JSON.parse(value) : undefined; } catch { return undefined; }
    }
    const deleteSnapshot = key => sql.run`DELETE FROM bookmark_snapshots WHERE snapshot_key = ${key}`.changes > 0;
    return { catalog, upsertBookmarkEntry, patchBookmarkEntry, removeBookmarkEntry,
        removeTagBindings, compatibilityForTargets,
        projectDatabaseCompatibility, pruneMissingChats,
        pruneChatMessages, stripDatabaseCompatibility, replaceChatEntries,
        migrateLegacyRecords, replaceDatabaseCompatibility, replaceDatabaseRecords,
        getSnapshotCatalog, replaceCatalog, takeLegacyTags,
        deleteSnapshot };
}

export {
    createBookmarkStore,
    normalizePreview,
    normalizeTagIds,
    readChatCompatibility,
    stripChatCompatibility,
};
