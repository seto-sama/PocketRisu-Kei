import { chatKey } from '../shared/chatShape.mjs'
import { withTransaction } from './sqlite.js'
const LEGACY_MIGRATION_KEY = 'legacy-chat-bookmarks-v1'

function normalizePreview(value, messageId) {
  const compact = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
  if (!compact) return messageId
  return compact.length > 50 ? `${compact.slice(0, 50)}…` : compact
}
function normalizeTagIds(value) {
  if (!Array.isArray(value)) return []
  const ids = new Set()
  for (const id of value) {
    const trimmed = typeof id === 'string' && id.trim()
    if (trimmed) ids.add(trimmed)
  }
  return [...ids]
}

function messageLookup(chat) {
  const messages = new Map()
  if (Array.isArray(chat.message)) {
    for (const message of chat.message) {
      if (message?.chatId) messages.set(message.chatId, message)
    }
  }
  return id => messages.get(id)
}

function readChatCompatibility(chat, { includeTagData = true, getMessage } = {}) {
  if (!chat || typeof chat !== 'object') return null
  const present =
    Object.hasOwn(chat, 'bookmarks') ||
    Object.hasOwn(chat, 'bookmarkNames') ||
    (includeTagData && Object.hasOwn(chat, 'bookmarkTagIds'))
  if (!present) return null
  if (!Array.isArray(chat.bookmarks) || !chat.bookmarks.length) return []
  getMessage ??= messageLookup(chat)
  return [...new Set(chat.bookmarks)].flatMap(messageId => {
    if (typeof messageId !== 'string' || !messageId) return []
    const message = getMessage(messageId)
    if (!message) return []
    const name = chat.bookmarkNames?.[messageId]
    return [
      {
        messageId,
        customName: typeof name === 'string' && name ? name : null,
        preview: normalizePreview(message.data, messageId),
        tagIds: includeTagData ? normalizeTagIds(chat.bookmarkTagIds?.[messageId]) : [],
      },
    ]
  })
}
function stripChatCompatibility(chat) {
  if (!chat || typeof chat !== 'object') return false
  let changed = false
  for (const key of ['bookmarks', 'bookmarkNames', 'bookmarkTagIds']) {
    if (Object.hasOwn(chat, key)) {
      delete chat[key]
      changed = true
    }
  }
  return changed
}

function* databaseChats(database) {
  if (!Array.isArray(database?.characters)) return
  for (const character of database.characters) {
    if (!Array.isArray(character?.chats)) continue
    for (const chat of character.chats) {
      if (chat) yield [character.chaId, chat]
    }
  }
}

function chatCompatibility(rows) {
  const data = { bookmarks: rows.map(row => row.messageId) }
  for (const { messageId, customName, tagIds } of rows) {
    if (customName) (data.bookmarkNames ??= {})[messageId] = customName
    if (tagIds.length) (data.bookmarkTagIds ??= {})[messageId] = tagIds
  }
  return data
}

function bookmarkName(value) {
  return typeof value === 'string' ? value.trim() || null : null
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
    `)
  const sql = db.createTagStore()
  const toEntry = row =>
    row && {
      characterId: row.character_id,
      chatId: row.chat_id,
      messageId: row.message_id,
      messageIndex: row.position,
      customName: row.custom_name,
      preview: row.preview,
      sortOrder: row.sort_order,
    }
  const meta = name => sql.get`SELECT value FROM bookmark_meta WHERE key = ${name}`?.value
  const setMeta = (name, value) => sql.run`
        INSERT INTO bookmark_meta(key, value) VALUES (${name}, ${value})
        ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  const getEntry = ({ characterId, chatId, messageId }) =>
    toEntry(sql.get`
        SELECT * FROM bookmarks
        WHERE character_id = ${characterId} AND chat_id = ${chatId} AND message_id = ${messageId}`)
  const putEntry = ({ characterId, chatId, messageId }, sortOrder, customName, preview) => sql.run`
        INSERT INTO bookmarks(character_id, chat_id, message_id, sort_order, custom_name, preview)
        VALUES (${characterId}, ${chatId}, ${messageId}, ${sortOrder}, ${customName}, ${preview})
        ON CONFLICT(character_id, chat_id, message_id) DO UPDATE SET
            sort_order = excluded.sort_order, custom_name = excluded.custom_name, preview = excluded.preview`
  const deleteBindings = ({ characterId, chatId, messageId }) => sql.run`
        DELETE FROM bookmark_tag_bindings
        WHERE character_id = ${characterId} AND chat_id = ${chatId} AND message_id = ${messageId}`
  function removeEntry(entry) {
    deleteBindings(entry)
    return sql.run`
            DELETE FROM bookmarks WHERE character_id = ${entry.characterId}
                AND chat_id = ${entry.chatId} AND message_id = ${entry.messageId}`.changes
  }
  const clearAll = () => db.exec('DELETE FROM bookmark_tag_bindings; DELETE FROM bookmarks')
  const snapshotCatalog = snapshotKey =>
    sql.get`SELECT catalog_json FROM bookmark_snapshots WHERE snapshot_key = ${snapshotKey}`?.catalog_json
  const key = row => `${row.characterId}\0${row.chatId}\0${row.messageId}`
  const revision = () => Number(meta('revision') ?? 0) || 0
  const bump = () => setMeta('revision', String(revision() + 1))
  function withTags(rows, bindings) {
    const entries = rows.map(row => ({ ...toEntry(row), tagIds: [] }))
    const map = new Map(entries.map(entry => [key(entry), entry]))
    bindings.forEach(binding => map.get(key(toEntry(binding)))?.tagIds.push(binding.tag_id))
    return entries
  }
  const chatRows = (characterId, chatId) =>
    withTags(
      sql.all`SELECT * FROM bookmarks WHERE character_id = ${characterId} AND chat_id = ${chatId}
            ORDER BY sort_order, rowid`,
      sql.all`SELECT * FROM bookmark_tag_bindings WHERE character_id = ${characterId} AND chat_id = ${chatId}
            ORDER BY rowid`,
    )
  const allRows = includeMessageIndex =>
    withTags(
      includeMessageIndex
        ? sql.all`SELECT b.*, m.position FROM bookmarks b
            JOIN messages m ON m.character_id = b.character_id AND m.chat_id = b.chat_id
              AND m.message_key = b.message_id
            ORDER BY b.rowid`
        : sql.all`SELECT * FROM bookmarks ORDER BY rowid`,
      sql.all`SELECT * FROM bookmark_tag_bindings ORDER BY rowid`,
    )
  function catalog({ includeMessageIndex = false } = {}) {
    return {
      revision: revision(),
      entries: allRows(includeMessageIndex).map(row => ({
        ...row,
        name: row.customName || row.preview || row.messageId,
      })),
    }
  }
  function insertBindings(entry, ids) {
    ids.forEach(
      id => sql.run`
            INSERT OR IGNORE INTO bookmark_tag_bindings (character_id, chat_id, message_id, tag_id)
            VALUES (${entry.characterId}, ${entry.chatId}, ${entry.messageId}, ${id})`,
    )
  }
  function replaceBindings(entry, ids) {
    deleteBindings(entry)
    insertBindings(entry, normalizeTagIds(ids))
  }
  function upsertBookmarkEntry(entry) {
    if (!entry?.characterId || !entry.chatId || !entry.messageId) return false
    withTransaction(db, () => {
      const sortOrder =
        getEntry(entry)?.sortOrder ?? sql.get`SELECT COALESCE(MAX(sort_order) + 1, 0) AS next FROM bookmarks`.next
      putEntry(entry, sortOrder, bookmarkName(entry.name), normalizePreview(entry.preview, entry.messageId))
      replaceBindings(entry, entry.tagIds)
      bump()
    })
    return true
  }
  const patchBookmarkEntry = (target, patch) =>
    withTransaction(db, () => {
      patch ??= {}
      const row = getEntry(target)
      if (!row) return false
      const name = Object.hasOwn(patch, 'name') ? bookmarkName(patch.name) : row.customName
      putEntry(row, row.sortOrder, name, row.preview)
      if (Object.hasOwn(patch, 'tagIds')) replaceBindings(row, patch.tagIds)
      bump()
      return true
    })
  const removeBookmarkEntry = target =>
    Boolean(
      target?.characterId &&
      target.chatId &&
      target.messageId &&
      withTransaction(db, () => {
        const changed = removeEntry(target) > 0
        if (changed) bump()
        return changed
      }),
    )
  const removeTagBindings = tagIds =>
    withTransaction(db, () => {
      let removed = 0
      for (const id of tagIds) {
        removed += sql.run`DELETE FROM bookmark_tag_bindings WHERE tag_id = ${id}`.changes
      }
      if (removed) bump()
      return removed
    })
  function compatibilityForTargets(targets) {
    const entries = targets.map(({ characterId, chatId }) => ({
      characterId,
      chatId,
      data: chatCompatibility(chatRows(characterId, chatId)),
    }))
    return { entries }
  }
  function projectDatabaseCompatibility(database) {
    const byChat = Map.groupBy(allRows(), row => chatKey(row.characterId, row.chatId))
    for (const [characterId, chat] of databaseChats(database)) {
      stripChatCompatibility(chat)
      const rows = byChat.get(chatKey(characterId, chat.id))
      if (rows) Object.assign(chat, chatCompatibility(rows))
    }
    return database
  }
  const pruneEntries = remove =>
    withTransaction(db, () => {
      const removed = remove().changes
      if (removed) {
        sql.run`DELETE FROM bookmark_tag_bindings AS binding WHERE NOT EXISTS (
                SELECT 1 FROM bookmarks WHERE character_id = binding.character_id
                    AND chat_id = binding.chat_id AND message_id = binding.message_id)`
        bump()
      }
      return removed
    })
  const pruneMissingChats = () =>
    pruneEntries(
      () => sql.run`
        DELETE FROM bookmarks WHERE NOT EXISTS (
            SELECT 1 FROM chats WHERE character_id = bookmarks.character_id AND chat_id = bookmarks.chat_id)`,
    )
  const pruneChatMessages = (characterId, chatId) =>
    pruneEntries(
      () => sql.run`
        DELETE FROM bookmarks WHERE character_id = ${characterId} AND chat_id = ${chatId} AND NOT EXISTS (
            SELECT 1 FROM messages WHERE character_id = bookmarks.character_id
                AND chat_id = bookmarks.chat_id AND message_key = bookmarks.message_id)`,
    )
  function stripDatabaseCompatibility(database) {
    let changed = false
    for (const [, chat] of databaseChats(database)) changed = stripChatCompatibility(chat) || changed
    return changed
  }
  function putChatEntries(characterId, chatId, rows) {
    sql.run`DELETE FROM bookmark_tag_bindings WHERE character_id = ${characterId} AND chat_id = ${chatId}`
    sql.run`DELETE FROM bookmarks WHERE character_id = ${characterId} AND chat_id = ${chatId}`
    rows.forEach((row, i) => {
      const entry = { characterId, chatId, messageId: row.messageId }
      putEntry(entry, i, row.customName, row.preview)
      insertBindings(entry, row.tagIds)
    })
  }
  const replaceChatEntries = (characterId, chatId, rows) =>
    withTransaction(db, () => {
      putChatEntries(characterId, chatId, rows)
      bump()
    })
  function ingest(database, { includeTagData = false } = {}) {
    let importedChats = 0
    for (const [characterId, chat] of databaseChats(database)) {
      if (!characterId || !chat.id) continue
      const rows = readChatCompatibility(chat, { includeTagData })
      if (!rows) continue
      putChatEntries(characterId, chat.id, rows)
      importedChats++
    }
    return importedChats
  }
  const migrateLegacyRecords = records =>
    withTransaction(db, () => {
      const complete = meta(LEGACY_MIGRATION_KEY) === '1'
      let changed = false
      for (const database of records) {
        if (!complete) ingest(database)
        changed = stripDatabaseCompatibility(database) || changed
      }
      if (!complete) {
        setMeta(LEGACY_MIGRATION_KEY, '1')
        bump()
      }
      return { changed, migrated: !complete }
    })
  const replaceDatabaseRecords = records =>
    withTransaction(db, () => {
      clearAll()
      let importedChats = 0
      let changed = false
      for (const database of records) {
        importedChats += ingest(database, { includeTagData: true })
        changed = stripDatabaseCompatibility(database) || changed
      }
      setMeta(LEGACY_MIGRATION_KEY, '1')
      bump()
      return { changed, migrated: true, importedChats }
    })
  const replaceDatabaseCompatibility = database => replaceDatabaseRecords([database])
  const replaceCatalog = value =>
    withTransaction(db, () => {
      clearAll()
      ;(Array.isArray(value?.entries) ? value.entries : []).forEach((row, i) => {
        if (!row?.characterId || !row.chatId || !row.messageId) return
        putEntry(
          row,
          Number.isFinite(row.sortOrder) ? row.sortOrder : i,
          typeof row.customName === 'string' && row.customName ? row.customName : null,
          normalizePreview(row.preview, row.messageId),
        )
        replaceBindings(row, row.tagIds)
      })
      bump()
    })
  // Tag names moved to the database root; the startup migration takes the old table's rows once.
  function takeLegacyTags() {
    if (!sql.get`SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = 'bookmark_tags'`) return []
    const tags = sql.all`SELECT id, name FROM bookmark_tags ORDER BY sort_order, rowid`
    db.exec('DROP TABLE bookmark_tags')
    return tags
  }
  function getSnapshotCatalog(key) {
    const value = snapshotCatalog(key)
    try {
      return value ? JSON.parse(value) : undefined
    } catch {
      return undefined
    }
  }
  const deleteSnapshot = key => sql.run`DELETE FROM bookmark_snapshots WHERE snapshot_key = ${key}`.changes > 0
  return {
    catalog,
    upsertBookmarkEntry,
    patchBookmarkEntry,
    removeBookmarkEntry,
    removeTagBindings,
    compatibilityForTargets,
    projectDatabaseCompatibility,
    pruneMissingChats,
    pruneChatMessages,
    stripDatabaseCompatibility,
    replaceChatEntries,
    migrateLegacyRecords,
    replaceDatabaseCompatibility,
    replaceDatabaseRecords,
    getSnapshotCatalog,
    replaceCatalog,
    takeLegacyTags,
    deleteSnapshot,
  }
}

export { createBookmarkStore, readChatCompatibility, stripChatCompatibility }
