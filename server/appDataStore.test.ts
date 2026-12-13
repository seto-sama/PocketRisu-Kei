import { databaseToEntities, entitiesToDatabase, diffEntities, createEntityDelta } from '../shared/entities.mjs'
import { hash } from 'node:crypto'
import { hashedStorageKey, llmTranslateCachePrefix } from '../shared/cacheStorage.mjs'
import { createEntityService } from './entityService.js'
// @vitest-environment node
import { openDatabase } from './sqlite.js'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { Packr, Unpackr } from 'msgpackr'
import { AppDataConflictError, createAppDataStore } from './appDataStore.js'
import { migrateMainDatabase } from './migrations/mainDatabaseSchema.js'
import { createDelta } from '../shared/guardedDelta.mjs'


const openDatabases: DatabaseSync[] = []

function createStore() {
    const sqlite = openDatabase(':memory:')
    openDatabases.push(sqlite)
    return { sqlite, store: createAppDataStore(sqlite) }
}

function sampleDatabase() {
    return {
        characters: [{
            chaId: 'character-1',
            name: '해적 리수',
            image: 'assets/portrait.png',
            unknownCharacterField: { nested: false },
            chats: [{
                id: 'chat-1',
                name: '첫 채팅',
                folderId: null,
                modules: ['module-1'],
                localLore: 'kept in full chat content',
                message: [
                    { chatId: 'message-1', role: 'user', data: '' },
                    {
                        chatId: 'message-2',
                        role: 'char',
                        data: '안녕하세요 👋',
                        swipes: ['안녕', '반가워요'],
                        unknownMessageField: 0,
                    },
                ],
            }],
        }],
        language: 'ko',
        enabled: false,
        nullable: null,
        count: 0,
        botPresets: [{ id: 'preset-1', name: '기본', temperature: 80 }],
        activePromptPresetId: 'preset-1',
        modules: [{ id: 'module-1', name: 'Lore', lorebook: [] }],
        plugins: [{ name: 'legacy-plugin', version: '1.0.0' }],
        pluginV2: [{ id: 'plugin-v2', name: 'Plugin V2' }],
        personas: [{ id: 'persona-1', name: '선장' }],
        pluginCustomStorage: {
            empty: '',
            zero: 0,
            nested: { value: true },
        },
        unknownFutureRoot: { value: ['preserved'] },
    }
}

afterEach(() => {
    while (openDatabases.length > 0) openDatabases.pop()?.close()
})

describe('plugin storage namespaces', () => {
    it('migrates the old table and KV records without changing values or overwriting newer storage', () => {
        const sqlite = openDatabase(':memory:')
        openDatabases.push(sqlite)
        sqlite.exec(`
          CREATE TABLE app_data_state (id INTEGER PRIMARY KEY, schema_version INTEGER, revision INTEGER,
            initialized INTEGER, updated_at INTEGER);
          INSERT INTO app_data_state VALUES (1, 1, 8, 0, 0);
          CREATE TABLE app_plugin_storage (storage_key TEXT PRIMARY KEY, payload BLOB, revision INTEGER);
          CREATE TABLE kv (key TEXT PRIMARY KEY, value BLOB);
        `)
        const saved = new Packr({ useRecords: false }).pack({ preserved: true })
        sqlite.prepare('INSERT INTO app_plugin_storage VALUES (?, ?, ?)').run('shared', saved, 8)
        const key = Buffer.from('shared').toString('base64url')
        const kvWrite = sqlite.prepare('INSERT INTO kv VALUES (?, ?)')
        const raw = Buffer.from('{"legacy":true}')
        kvWrite.run(`cache/plugin-storage/${key}.json`, raw)
        kvWrite.run(`cache/plugin-storage-meta/${key}.json`, Buffer.from('{"plugin":"owner"}'))
        kvWrite.run('cache/unrelated/value', Buffer.from('keep'))

        migrateMainDatabase(sqlite)
        const store = createAppDataStore(sqlite)
        expect(store.getState()).toMatchObject({ revision: 8, projectionEtag: 'm0' })
        expect(Buffer.from(sqlite.prepare("SELECT payload FROM plugin_storage WHERE namespace = 'includedInSave'").get().payload))
            .toEqual(saved)
        expect(store.getPluginStorage('localForage', 'shared')).toEqual(raw)
        expect(store.listPluginStorage('localForage')).toEqual([{ key: 'shared', owner: 'owner' }])
        expect(sqlite.prepare('SELECT key FROM kv').all()).toEqual([{ key: 'cache/unrelated/value' }])

        store.writePluginStorage('localForage', 'shared', Buffer.from('new'))
        kvWrite.run(`cache/plugin-storage/${key}.json`, raw)
        const reloaded = createAppDataStore(sqlite)
        expect(reloaded.getPluginStorage('localForage', 'shared')).toEqual(Buffer.from('new'))
    })

    it('isolates identical keys and keeps on-demand storage outside save replacement and sync', () => {
        const { store } = createStore()
        store.replaceFromProjection(sampleDatabase())
        const before = store.getState().projectionEtag
        store.writePluginStorage('localStorage', 'zero', Buffer.from('string'), 'first')
        store.writePluginStorage('localForage', 'zero', Buffer.from('binary'), 'second')
        expect(store.getState().projectionEtag).toBe(before)
        expect(store.exportProjection().pluginCustomStorage.zero).toBe(0)

        const changed = sampleDatabase()
        changed.pluginCustomStorage.zero = 7
        store.commitEntities([{ target: { kind: 'plugin-storage' }, value: changed.pluginCustomStorage }])
        store.replaceFromProjection(changed)
        expect(store.getPluginStorage('localStorage', 'zero')).toEqual(Buffer.from('string'))
        expect(store.getPluginStorage('localForage', 'zero')).toEqual(Buffer.from('binary'))
        store.writePluginStorage('localStorage', 'zero', Buffer.from('edited'))
        expect(store.listPluginStorage('localStorage')).toEqual([{ key: 'zero', owner: 'first' }])
        store.clearPluginStorage('localStorage')
        expect(store.getPluginStorage('localStorage', 'zero')).toBeNull()
        expect(store.getPluginStorage('localForage', 'zero')).toEqual(Buffer.from('binary'))
    })

    it('imports without overwriting server values and rolls back invalid replacement entries', () => {
        const { store } = createStore()
        store.writePluginStorage('localStorage', 'same', Buffer.from('server'), 'owner')
        store.importPluginStorage('localStorage', [
            { key: 'same', value: Buffer.from('browser') },
            { key: '', value: Buffer.from('empty key') },
        ])
        expect(store.getPluginStorage('localStorage', 'same')).toEqual(Buffer.from('server'))
        expect(store.getPluginStorage('localStorage', '')).toEqual(Buffer.from('empty key'))
        const before = Array.from(store.exportPluginStorage())
        expect(() => store.replacePluginStorage([
            { namespace: 'localForage', key: 'valid', value: Buffer.from('data') },
            { namespace: 'includedInSave', key: 'invalid', value: Buffer.from('data') },
        ])).toThrow('Unsupported plugin storage namespace')
        expect(Array.from(store.exportPluginStorage())).toEqual(before)
    })
})

describe('relational app data projection', () => {
    it('excludes device selection from writes and previously stored character rows', () => {
        const { sqlite, store } = createStore()
        const source = sampleDatabase()
        Object.assign(source.characters[0], { chatPage: 1 })
        store.replaceFromProjection(source)
        const packr = new Packr({ useRecords: false })
        const unpackr = new Unpackr({ useRecords: false })
        const row = sqlite.prepare('SELECT payload FROM characters').get() as { payload: Buffer }
        const metadata = unpackr.unpack(row.payload)
        expect(metadata).not.toHaveProperty('chatPage')
        const target = { kind: 'character', id: source.characters[0].chaId }
        const before = store.getEntity(target)
        expect(createEntityService({ appDataStore: store }).apply({ operations: [{
            target, changes: createEntityDelta(before, { ...before, chatPage: 2 }, target),
        }] }).changed).toBe(false)

        sqlite.prepare('UPDATE characters SET payload = ?').run(
            packr.pack({ ...metadata, chatPage: 2 }),
        )
        expect(store.exportProjection().characters[0]).not.toHaveProperty('chatPage')
        expect(store.exportProjection({ includeMessages: false }).characters[0]).not.toHaveProperty('chatPage')
        expect(store.listCharacterStorage()[0].character).not.toHaveProperty('chatPage')
    })

    function auditWrites(sqlite: any, table: string, key: string) {
        sqlite.exec(`CREATE TEMP TABLE writes (operation TEXT, item_key TEXT)`)
        for (const operation of ['INSERT', 'UPDATE', 'DELETE']) {
            sqlite.exec(`CREATE TEMP TRIGGER audit_${operation} AFTER ${operation} ON ${table}
                BEGIN INSERT INTO writes VALUES ('${operation}', ${operation === 'DELETE' ? 'OLD' : 'NEW'}.${key}); END`)
        }
        return () => sqlite.prepare('SELECT operation, item_key FROM writes').all()
    }

    it.each(['snapshot', 'delta'])('writes only changed message rows through %s saves', mode => {
        const { sqlite, store } = createStore()
        store.replaceFromProjection(sampleDatabase())
        const writes = auditWrites(sqlite, 'messages', 'message_key')
        const save = (edit: (chat: any) => void) => {
            const { chat: before, etag } = store.getChatState('character-1', 'chat-1')
            const chat = structuredClone(before)
            edit(chat)
            const result = mode === 'delta'
                ? store.commitChatDelta('character-1', 'chat-1', createDelta(before, chat))
                : store.commitChat('character-1', 'chat-1', chat, etag)
            expect(store.getChatState('character-1', 'chat-1')?.chat).toEqual(chat)
            return result
        }
        save(chat => { chat.message.push({ chatId: 'message-3', role: 'user', data: 'new' }) })
        expect(writes()).toEqual([{ operation: 'INSERT', item_key: 'message-3' }])
        sqlite.exec('DELETE FROM writes')
        save(chat => { chat.message[1].swipes.push('edited swipe') })
        expect(writes()).toEqual([{ operation: 'UPDATE', item_key: 'message-2' }])
        sqlite.exec('DELETE FROM writes')
        save(chat => { chat.note = 'only content metadata changed' })
        expect(writes()).toEqual([])
        save(chat => { chat.message.reverse() })
        expect(writes().every((row: any) => row.operation === 'UPDATE' && row.item_key !== 'message-2')).toBe(true)
        expect(store.getChatState('character-1', 'chat-1')?.chat.message.map((m: any) => m.chatId))
            .toEqual(['message-3', 'message-2', 'message-1'])
        sqlite.exec('DELETE FROM writes')
        save(chat => { chat.message.pop() })
        expect(writes()).toEqual([{ operation: 'DELETE', item_key: 'message-1' }])
        sqlite.exec('DELETE FROM writes')
        save(chat => { chat.message = [] })
        expect(writes()).toHaveLength(2)
        expect(writes().every((row: any) => row.operation === 'DELETE')).toBe(true)
    })

    it('rejects duplicate message IDs without changing stored chat data', () => {
        const { store } = createStore()
        store.replaceFromProjection(sampleDatabase())
        const beforeChat = store.getChatState('character-1', 'chat-1')
        const beforeState = store.getState()
        const current = beforeChat!.chat
        const message = [{ chatId: 'same', data: 'a' }, { chatId: 'same', data: 'b' }]

        expect(() => store.commitChat(
            'character-1', 'chat-1', { ...current, message } as any, beforeChat.etag,
        )).toThrow()
        expect(store.getChatState('character-1', 'chat-1')).toEqual(beforeChat)
        expect(store.getState()).toEqual(beforeState)
    })

    it('assigns missing legacy message IDs once during initialization', () => {
        const { store } = createStore()
        const source = sampleDatabase()
        delete source.characters[0].chats[0].message[0].chatId

        store.replaceFromProjection(source)
        const chat = store.getChatState('character-1', 'chat-1')?.chat
        expect(chat.message[0]).toMatchObject(source.characters[0].chats[0].message[0])
        expect(chat.message[0].chatId).toEqual(expect.any(String))
        expect(chat.message[0].chatId).not.toBe('')

        store.commitEntities([])
        expect(store.getChatState('character-1', 'chat-1')?.chat).toEqual(chat)
    })

    it.each([
        ['botPresets', 'presets', 'item_key'],
        ['pluginCustomStorage', 'plugin_storage', 'storage_key'],
    ])('reconciles %s through the same incremental payload writer', (field, table, key) => {
        const { sqlite, store } = createStore()
        const source: any = sampleDatabase()
        source[field] = field === 'pluginCustomStorage'
            ? { a: { name: 'a' }, b: { name: 'b' } }
            : [{ id: 'a', name: 'a' }, { id: 'b', name: 'b' }]
        store.replaceFromProjection(source)
        const writes = auditWrites(sqlite, table, key)
        const projection = store.exportProjection({ includeMessages: false })
        if (field === 'pluginCustomStorage') projection[field].b.name = 'changed'
        else projection[field][1].name = 'changed'
        store.commitEntities([{
            target: field === 'pluginCustomStorage' ? { kind: 'plugin-storage' } : { kind: 'collection', field },
            value: projection[field],
        }])
        expect(writes()).toEqual([{ operation: 'UPDATE', item_key: 'b' }])
        sqlite.exec('DELETE FROM writes')
        if (field === 'pluginCustomStorage') {
            delete projection[field].a
            projection[field].c = 'new'
        } else {
            projection[field] = [projection[field][1], { id: 'c', name: 'new' }, projection[field][0]]
        }
        store.commitEntities([{
            target: field === 'pluginCustomStorage' ? { kind: 'plugin-storage' } : { kind: 'collection', field },
            value: projection[field],
        }])
        expect(store.exportProjection({ includeMessages: false })).toEqual(projection)
        expect(writes().filter((row: any) => row.operation === 'INSERT'))
            .toEqual([{ operation: 'INSERT', item_key: 'c' }])
    })

    it.each(['snapshot', 'delta'])('preserves unrelated chats and payloads on %s reordering', mode => {
        const { sqlite, store } = createStore()
        const source = sampleDatabase()
        source.characters[0].chats.push({ ...structuredClone(source.characters[0].chats[0]), id: 'chat-2' })
        store.replaceFromProjection(source)
        const untouched = store.getChatState('character-1', 'chat-2')
        sqlite.exec(`CREATE TEMP TRIGGER reject_payload_update BEFORE UPDATE OF payload ON messages
            BEGIN SELECT RAISE(ABORT, 'unexpected payload update'); END`)
        const { chat: before, etag } = store.getChatState('character-1', 'chat-1')
        const chat = structuredClone(before)
        chat.message.reverse()
        if (mode === 'delta') store.commitChatDelta('character-1', 'chat-1', createDelta(before, chat))
        else store.commitChat('character-1', 'chat-1', chat, etag)
        expect(store.getChatState('character-1', 'chat-1')?.chat.message).toEqual(chat.message)
        expect(store.getChatState('character-1', 'chat-2')).toEqual(untouched)
    })

    it.each(['snapshot', 'delta'])('rolls back row moves and deletes if a %s write fails', mode => {
        const { sqlite, store } = createStore()
        store.replaceFromProjection(sampleDatabase())
        const before = store.exportProjection()
        const state = store.getState()
        sqlite.exec(`CREATE TEMP TRIGGER reject_message BEFORE INSERT ON messages
            WHEN NEW.message_key = 'reject' BEGIN SELECT RAISE(ABORT, 'test failure'); END`)
        const { chat, etag } = store.getChatState('character-1', 'chat-1')
        const edited = {
            ...chat, message: [chat.message[1], { chatId: 'reject', data: 'new' }],
        }
        expect(() => mode === 'delta'
            ? store.commitChatDelta('character-1', 'chat-1', createDelta(chat, edited))
            : store.commitChat('character-1', 'chat-1', edited, etag)).toThrow('test failure')
        expect(store.exportProjection()).toEqual(before)
        expect(store.getState()).toEqual(state)
    })

    it('round-trips a full compatibility projection without losing unknown fields or order', () => {
        const { store } = createStore()
        const source = sampleDatabase()

        const result = store.replaceFromProjection(source)

        expect(result.revision).toBe(1)
        expect(store.exportProjection()).toEqual(source)
        expect(store.getState()).toMatchObject({
            revision: 1,
            initialized: true,
        })
    })

    it('reports stored plugin bytes by V3 owner and separates unclassified values', () => {
        const { store } = createStore()
        const source:any = sampleDatabase()
        source.plugins.push(
            { name: 'small-v3', displayName: 'Small V3', version: '3.0' },
            { name: 'memory-v3', displayName: 'Memory V3', version: '3.0' },
        )
        source.pluginCustomStorage.empty = 'x'
        source.pluginCustomStorage.nested = 'x'.repeat(1_000)
        source.pluginStorageMeta = {
            nested: { plugin: 'memory-v3', updatedAt: 1 },
            empty: { plugin: 'small-v3', updatedAt: 1 },
            zero: { plugin: 'missing-plugin', updatedAt: 1 },
        }
        store.replaceFromProjection(source)

        const stats = store.pluginStorageFootprint()

        expect(stats.plugins).toEqual([
            expect.objectContaining({ name: 'memory-v3', displayName: 'Memory V3' }),
            expect.objectContaining({ name: 'small-v3', displayName: 'Small V3' }),
        ])
        expect(stats.plugins[0].bytes).toBeGreaterThan(stats.plugins[1].bytes)
        expect(stats.unclassifiedBytes).toBeGreaterThan(0)
        expect(stats.totalBytes).toBe(
            stats.plugins[0].bytes + stats.plugins[1].bytes + stats.unclassifiedBytes,
        )
    })

    it('normalizes stored triggers to V2 while preserving Lua and reporting retired code', () => {
        const sqlite = openDatabase(':memory:')
        openDatabases.push(sqlite)
        const removed: unknown[] = []
        const store = createAppDataStore(sqlite, { onTriggerCodeRemoved: entry => removed.push(entry) })
        const database = sampleDatabase()
        const trigger = (type: string, code: string) => ({ comment: '', type: 'start', conditions: [], effect: [{ type, code }] })
        Object.assign(database.characters[0], { triggerscript: [trigger('triggercode', 'old'), trigger('triggerlua', 'lua')] })
        Object.assign(database.modules[0], { trigger: [trigger('triggercode', 'module code'), {
            comment: 'Legacy', type: 'manual', conditions: [], effect: [{ type: 'setvar', var: 'counter', operator: '=', value: '1' }],
        }] })

        store.replaceFromProjection(database)

        const stored = store.exportProjection({ includeMessages: false })
        expect(stored.characters[0].triggerscript).toEqual([trigger('triggerlua', 'lua')])
        expect(stored.modules[0].trigger).toMatchObject([
            { effect: [{ type: 'v2Header' }] },
            { comment: 'Legacy', effect: [{ type: 'v2SetVar', var: 'counter' }] },
        ])
        expect(removed).toEqual([
            { owner: 'character "해적 리수"', code: 'old' },
            { owner: 'module "Lore"', code: 'module code' },
        ])
    })

    it('exports a message-free compatibility projection containing chat stubs', () => {
        const { store } = createStore()
        store.replaceFromProjection(sampleDatabase())

        const compatibilityExport = store.exportProjection({ includeMessages: false })

        expect(compatibilityExport.characters[0].chats[0]).toEqual({
            id: 'chat-1',
            name: '첫 채팅',
            folderId: null,
            modules: ['module-1'],
            _stub: true,
        })
    })

    it('rebuilds chat metadata from its fields even when the input claims to be a stub', () => {
        const { store } = createStore()
        const source = sampleDatabase()
        source.characters[0].chats.push({ id: 'chat-2', name: '스텁', _stub: true, localLore: 'leaked' } as any)

        store.replaceFromProjection(source)

        expect(store.exportProjection({ includeMessages: false }).characters[0].chats[1])
            .toEqual({ id: 'chat-2', name: '스텁', _stub: true })
    })

    it('reports projection, character, and module storage sizes', () => {
        const { store } = createStore()
        store.replaceFromProjection(sampleDatabase())

        expect(store.estimateProjectionBytes()).toBeGreaterThan(0)
        expect(store.listCharacterStorage()).toEqual([
            expect.objectContaining({
                character: expect.objectContaining({
                    chaId: 'character-1',
                    name: '해적 리수',
                }),
                cardBytes: expect.any(Number),
                chatBytes: expect.any(Number),
            }),
        ])
        expect(store.listCharacterStorage()[0].chatBytes).toBeGreaterThan(0)
        expect(store.listModuleStorage()).toEqual([
            expect.objectContaining({
                module: expect.objectContaining({ id: 'module-1', name: 'Lore' }),
                bodyBytes: expect.any(Number),
            }),
        ])
    })

    it('uses revision compare-and-swap for destructive projection replacement', () => {
        const { store } = createStore()
        store.replaceFromProjection(sampleDatabase())

        expect(() => store.replaceFromProjection(
            { characters: [], language: 'en' },
            { expectedRevision: 0 },
        )).toThrow(AppDataConflictError)

        expect(store.exportProjection()).toEqual(sampleDatabase())
        const committed = store.replaceFromProjection(
            { characters: [], language: 'en' },
            { expectedRevision: 1 },
        )
        expect(committed.revision).toBe(2)
        expect(store.exportProjection()).toEqual({ characters: [], language: 'en' })
    })

    it('repairs missing and duplicate physical ids once and keeps them stable', () => {
        const { store } = createStore()
        store.replaceFromProjection({
            characters: [
                { name: 'missing', chats: [{ name: 'missing chat', message: [] }] },
                { chaId: '@0', name: 'collision', chats: [] },
            ],
        })

        const first = store.exportProjection()
        const second = store.exportProjection()
        const characterIds = first.characters.map((character: any) => character.chaId)

        expect(new Set(characterIds).size).toBe(2)
        expect(first.characters[0].chats[0].id).toBeTruthy()
        expect(second).toEqual(first)
    })
})

describe('entity metadata synchronization', () => {
    function editMetadata(store: ReturnType<typeof createAppDataStore>, edit: (database: any) => void) {
        const before = store.readEntities().entries
        const incoming = entitiesToDatabase(structuredClone(before))
        edit(incoming)
        return createEntityService({ appDataStore: store }).apply({ operations: diffEntities(before, databaseToEntities(incoming)) })
    }

    it('updates explicit root edits without changing unrelated fields or chat bodies', () => {
        const { store } = createStore()
        store.replaceFromProjection(sampleDatabase())
        const before = store.getChatState('character-1', 'chat-1')
        const result = editMetadata(store, incoming => {
            incoming.language = 'en'
            delete incoming.unknownFutureRoot
            incoming.compactMode = true
        })
        expect(result).toMatchObject({ changed: true, revision: 2 })
        expect(store.getEntity({ kind: 'settings' })).toMatchObject({ language: 'en', compactMode: true, enabled: false })
        expect(store.getEntity({ kind: 'settings' })).not.toHaveProperty('unknownFutureRoot')
        expect(store.getChatState('character-1', 'chat-1')).toEqual(before)
    })

    it('reorders characters and chats while keeping bodies attached to their IDs', () => {
        const { store } = createStore()
        const source = sampleDatabase()
        source.characters[0].chats.push({ id: 'chat-2', name: 'Second', message: [{ chatId: 'message-3', role: 'user', data: 'second body' }] })
        source.characters.push({ chaId: 'character-2', name: 'Second character', chats: [] })
        store.replaceFromProjection(source)
        const before = store.getChatState('character-1', 'chat-1')?.chat
        editMetadata(store, incoming => {
            incoming.characters.reverse()
            incoming.characters[1].chats.reverse()
        })
        expect(store.getEntity({ kind: 'character-index' })).toEqual([{ chaId: 'character-2' }, { chaId: 'character-1' }])
        expect(store.getEntity({ kind: 'character', id: 'character-1' }).chats.map((chat: any) => chat.id)).toEqual(['chat-2', 'chat-1'])
        expect(store.getChatState('character-1', 'chat-1')?.chat).toEqual(before)
        expect(store.getChatState('character-1', 'chat-2')?.chat.message[0].data).toBe('second body')
    })

    it('adds and deletes chat metadata without interpreting stubs as chat bodies', () => {
        const { store } = createStore()
        const source = sampleDatabase()
        source.characters[0].chats.push({ id: 'chat-2', name: 'Kept', message: [{ chatId: 'message-3', role: 'user', data: 'kept body' }] })
        store.replaceFromProjection(source)
        editMetadata(store, incoming => {
            incoming.characters[0].chats = [incoming.characters[0].chats[1], { id: 'chat-3', name: 'New', _stub: true }]
        })
        expect(store.getChatState('character-1', 'chat-1')).toBeUndefined()
        expect(store.getChatState('character-1', 'chat-2')?.chat.message[0].data).toBe('kept body')
        expect(store.getChatState('character-1', 'chat-3')?.chat).toMatchObject({ id: 'chat-3', name: 'New', message: [] })
    })

    it('reconciles metadata and ETags without replacing message content', () => {
        const { store } = createStore()
        store.replaceFromProjection(sampleDatabase())
        const before = store.getChatState('character-1', 'chat-1')
        editMetadata(store, incoming => {
            incoming.characters[0].chats[0].name = 'Renamed'
            incoming.characters[0].chats[0].folderId = null
        })
        const after = store.getChatState('character-1', 'chat-1')
        expect(after.chat).toMatchObject({ name: 'Renamed', folderId: null, localLore: 'kept in full chat content' })
        expect(after.chat.message).toEqual(before.chat.message)
        expect(after.etag).not.toBe(before.etag)
    })

    it('keeps the durable state unchanged when an entity save has no edits', () => {
        const { store } = createStore()
        store.replaceFromProjection(sampleDatabase())
        const beforeState = store.getState()
        expect(editMetadata(store, () => {})).toMatchObject({ changed: false, revision: beforeState.revision })
        expect(store.getState()).toEqual(beforeState)
    })
})

function readChatBody(store: ReturnType<typeof createAppDataStore>, base?: { revision: number, epoch: string }) {
    const read = store.getChatReadBody('character-1', 'chat-1', base)!
    return { delta: read.delta, sync: read.sync, value: new Unpackr({ useRecords: false }).unpack(read.body) }
}

describe('relational chat content CAS', () => {
    it.each([0, 15, 16, 65535, 65536])('splices %i stored messages across MessagePack array sizes', count => {
        const { store } = createStore()
        const chat = {
            id: 'chat-1', name: 'Synthetic room', message: Array.from({ length: count }, (_, index) => ({
                chatId: `message-${index}`, data: `Synthetic ${index} 한글 日本語`,
            })),
        }
        store.replaceFromProjection({ characters: [{ chaId: 'character-1', chats: [chat] }] })
        expect(readChatBody(store).value).toEqual(chat)
    })

    it('returns only changed message payloads for incremental reads across order and delete changes', () => {
        const { sqlite, store } = createStore()
        const initial = {
            id: 'chat-1', name: 'Chat', message: [
                { chatId: 'message-1', data: 'one' },
                { chatId: 'message-2', data: 'two' },
                { chatId: 'message-3', data: 'three' },
            ],
        }
        store.replaceFromProjection({ characters: [{ chaId: 'character-1', chats: [initial] }] })
        const base = store.getChatState('character-1', 'chat-1')
        expect(readChatBody(store).value).toEqual(initial)
        const changed = structuredClone(initial)
        changed.message[1].data = 'two edited'
        store.commitChatDelta('character-1', 'chat-1', createDelta(initial, changed))
        const editedBase = store.getChatState('character-1', 'chat-1')

        const reordered = {
            ...changed,
            message: [changed.message[2], changed.message[1], { chatId: 'message-4', data: 'four' }],
        }
        store.commitChatDelta('character-1', 'chat-1', createDelta(changed, reordered))

        const delta = readChatBody(store, base?.sync)
        expect(delta).toMatchObject({
            delta: true,
            sync: { epoch: base?.sync.epoch },
            value: {
                messageIds: ['message-3', 'message-2', 'message-4'],
                messages: [{ chatId: 'message-2', data: 'two edited' }, { chatId: 'message-4', data: 'four' }],
            },
        })
        expect(delta.value.chat).not.toHaveProperty('message')
        expect(readChatBody(store, editedBase?.sync).value.messages).toEqual([{ chatId: 'message-4', data: 'four' }])
        const latest = store.getChatState('character-1', 'chat-1')
        expect(readChatBody(store, latest?.sync).value).toEqual({ chat: delta.value.chat, messages: [] })

        const afterRestart = readChatBody(createAppDataStore(sqlite), base?.sync)
        expect(afterRestart.delta).toBeUndefined()
        expect(afterRestart.value.message).toEqual(reordered.message)
    })

    it('reads and patches chat fields independently of message payloads', () => {
        const { store, sqlite } = createStore()
        const modelBinding = { main: 'before' }
        const chat = { ...sampleDatabase().characters[0].chats[0], modelBinding,
            hypaV3Data: { summaries: [{ text: 'summary' }] }, bindedPersona: 'p' }
        store.replaceFromProjection({ characters: [{ chaId: 'c', chats: [chat] }] })
        sqlite.prepare('UPDATE messages SET payload = ?').run(Buffer.from([0xd9]))
        const read = (field: string) => store.getChatProjection('c', chat.id, field)
        expect(read('hypaSummaries')).toEqual(['summary'])
        expect(read('persona')).toEqual(['p'])
        const next = { modelBinding: { main: 'after' } }
        store.commitChatDelta('c', chat.id, createDelta(read('modelBinding'), next))
        expect(read('modelBinding')).toEqual(next)
        expect(() => read('inlays')).toThrow()
    })

    it('reads the newest messages with their offset in the full chat', () => {
        const { store } = createStore()
        const message = Array.from({ length: 5 }, (_, index) => ({ chatId: `message-${index}`, data: String(index) }))
        store.replaceFromProjection({ characters: [{ chaId: 'character-1', chats: [{ id: 'chat-1', name: 'Chat', message }] }] })
        const unpack = (body: Buffer) => new Unpackr({ useRecords: false }).unpack(body)

        const tail = store.getChatTailBody('character-1', 'chat-1', 2)!
        expect(tail.offset).toBe(3)
        expect(unpack(tail.body).message).toEqual(message.slice(3))
        const all = store.getChatTailBody('character-1', 'chat-1', 10)!
        expect(all.offset).toBe(0)
        expect(unpack(all.body).message).toEqual(message)
    })

    it('backfills incremental payload revisions when opening a pre-delta schema', () => {
        const { sqlite, store } = createStore()
        const initial = {
            id: 'chat-1', name: 'Chat', message: [
                { chatId: 'message-1', data: 'one' },
                { chatId: 'message-2', data: 'two' },
            ],
        }
        store.replaceFromProjection({ characters: [{ chaId: 'character-1', chats: [initial] }] })
        const before = store.getChatState('character-1', 'chat-1')
        sqlite.exec('DROP INDEX idx_messages_chat_payload_revision; ALTER TABLE messages DROP COLUMN payload_revision')

        const migrated = createAppDataStore(sqlite)
        const after = migrated.getChatState('character-1', 'chat-1')
        const delta = readChatBody(migrated, { revision: 0, epoch: after!.sync.epoch })
        expect(after?.sync.revision).toBe(before?.sync.revision)
        expect(delta.delta).toBe(true)
        expect(delta.value.messages).toEqual(initial.message)
    })

    it('does not advance revision when an acknowledged chat body is retried unchanged', () => {
        const { store } = createStore()
        store.replaceFromProjection(sampleDatabase())
        const { chat, etag } = store.getChatState('character-1', 'chat-1')
        const before = store.getState()

        const result = store.commitChat(
            'character-1', 'chat-1', chat, etag,
        )

        expect(result).toMatchObject({ changed: false, projectionChanged: false, revision: before.revision })
        expect(store.getState()).toEqual(before)
    })

    it('updates one chat body without changing its independently stored list metadata', () => {
        const { store } = createStore()
        const source = sampleDatabase()
        store.replaceFromProjection(source)
        const { chat: current, etag } = store.getChatState('character-1', 'chat-1')
        const incoming = {
            ...current,
            name: 'stale client-side name',
            folderId: 'stale-folder',
            message: [...current.message, {
                chatId: 'message-3', role: 'user', data: 'new message',
            }],
        }

        const committed = store.commitChat(
            'character-1',
            'chat-1',
            incoming,
            etag,
        )

        expect(committed.chat.name).toBe('첫 채팅')
        expect(committed.projectionChanged).toBe(false)
        expect(committed.chat.folderId).toBeNull()
        expect(committed.chat.message).toHaveLength(3)
        expect(store.exportProjection().characters[0].chats[0]).toEqual(committed.chat)
        expect(store.exportProjection({ includeMessages: false }).characters[0].chats[0].name)
            .toBe('첫 채팅')
    })

    it('does not resurrect optional metadata removed from the startup stub', () => {
        const { store } = createStore()
        const source = sampleDatabase()
        Object.assign(source.characters[0].chats[0], {
            lastDate: 123,
            folderId: 'folder-a',
            modules: ['module-a'],
        })
        store.replaceFromProjection(source)
        const startup = store.exportProjection({ includeMessages: false })
        const stub = startup.characters[0].chats[0]
        delete stub.lastDate
        delete stub.folderId
        delete stub.modules

        store.commitEntities([{ target: { kind: 'character', id: 'character-1' }, value: startup.characters[0] }])

        const hydrated = store.getChatState('character-1', 'chat-1')?.chat
        expect(hydrated).not.toHaveProperty('lastDate')
        expect(hydrated).not.toHaveProperty('folderId')
        expect(hydrated).not.toHaveProperty('modules')
        expect(hydrated.message).toHaveLength(2)
    })

    it('rejects a stale writer and leaves canonical rows unchanged', () => {
        const { store } = createStore()
        store.replaceFromProjection(sampleDatabase())
        const { chat: original, etag: staleEtag } = store.getChatState('character-1', 'chat-1')
        store.commitChat('character-1', 'chat-1', { ...original, note: 'another writer' }, staleEtag)
        const current = store.getChatState('character-1', 'chat-1')?.chat

        expect(() => store.commitChat(
            'character-1',
            'chat-1',
            { ...current, message: [{ chatId: 'bad', data: 'overwrite' }] },
            staleEtag,
        )).toThrow(AppDataConflictError)

        expect(store.getChatState('character-1', 'chat-1')?.chat).toEqual(current)
    })

    it('allows unrelated chat writers to commit against their own etags', () => {
        const { store } = createStore()
        const source = sampleDatabase()
        source.characters[0].chats.push({
            id: 'chat-2',
            name: '둘째 채팅',
            folderId: null,
            modules: [],
            localLore: '',
            message: [{ chatId: 'message-a', role: 'user', data: 'A' }],
        })
        store.replaceFromProjection(source)
        const { chat: first, etag: firstEtag } = store.getChatState('character-1', 'chat-1')
        const { chat: second, etag: secondEtag } = store.getChatState('character-1', 'chat-2')

        store.commitChat(
            'character-1', 'chat-1',
            { ...first, message: [...first.message, { chatId: 'message-3', data: 'one' }] },
            firstEtag,
        )
        store.commitChat(
            'character-1', 'chat-2',
            { ...second, message: [...second.message, { chatId: 'message-b', data: 'two' }] },
            secondEtag,
        )

        expect(store.getChatState('character-1', 'chat-1')?.chat.message.at(-1).data).toBe('one')
        expect(store.getChatState('character-1', 'chat-2')?.chat.message.at(-1).data).toBe('two')
    })

    it('advances the metadata ETag for chat list changes but not body commits', () => {
        const { store } = createStore()
        store.replaceFromProjection(sampleDatabase())
        const { chat, etag } = store.getChatState('character-1', 'chat-1')
        const initial = store.getState().projectionEtag

        store.commitChat('character-1', 'chat-1', {
            ...chat, message: [...chat.message, { chatId: 'message-3', role: 'user', data: 'body' }],
        }, etag)
        expect(store.getState().projectionEtag).toBe(initial)

        store.commitChat('character-1', 'chat-2', { id: 'chat-2', name: 'new', message: [] }, undefined)
        expect(store.getState().projectionEtag).not.toBe(initial)
    })
})


function translationKey(text: string) {
    return hashedStorageKey(llmTranslateCachePrefix, hash('sha256', text))
}

describe('cleanup reference snapshot', () => {
    it('scans persisted chats including server-only characters, trash, greetings, swipes, summaries and chat variables', () => {
        const { store } = createStore()
        store.replaceFromProjection({ characters: [
            { chaId: 'one', firstMessage: '{{inlay::greeting}}', alternateGreetings: ['alternate'], chats: [
                { id: 'chat', message: [{ role: 'char', data: '{{inlayed::server}}', swipes: ['{{inlayeddata::swipe}}'] },
                    { role: 'user', data: 'comment', isComment: true }], hypaV3Data: { summaries: [{ text: 'summary' }] },
                    scriptstate: { $portrait: '{{inlay::variable}}' } },
            ] },
            { chaId: 'trash', trashTime: 1, chats: [{ id: 'hidden', message: [{ role: 'char', data: '{{inlay::trash}}' }] }] },
        ] })
        const inlays = store.scanContentReferences('inlay', ['greeting', 'server', 'swipe', 'trash', 'variable', 'unused'])
        expect(inlays.used).toEqual([true, true, true, true, true, false])
        expect(Object.keys(inlays).sort()).toEqual(['kind', 'scannedAt', 'used'])
        const candidates = ['{{inlay::greeting}}', 'alternate', '{{inlayed::server}}', '{{inlayeddata::swipe}}', 'summary', '{{inlay::trash}}', 'comment', '{{inlay::variable}}', 'unused']
        const keys = candidates.map(translationKey)
        const translations = store.scanContentReferences('translation-cache', keys)
        expect(translations.used).toEqual([true, true, true, true, true, true, false, false, false])
        expect(Object.keys(translations).sort()).toEqual(['kind', 'scannedAt', 'used'])
        expect(JSON.stringify(translations)).not.toContain('summary')
        const before = store.getState().revision
        store.scanContentReferences('inlay', [])
        expect(store.getState().revision).toBe(before)
    })

    it('fails closed when stored messages cannot be decoded', () => {
        const { store, sqlite } = createStore()
        store.replaceFromProjection(sampleDatabase())
        sqlite.prepare('UPDATE messages SET payload = ?').run(Buffer.from([0xd9]))
        expect(() => store.scanContentReferences('inlay', ['known'])).toThrow()
        expect(() => store.scanContentReferences('translation-cache', ['known'])).toThrow()
    })
})

it('protects hidden folder references without disclosing hidden messages, ids, or totals', () => {
    const { store } = createStore()
    store.replaceFromProjection({
        characters: [
            { chaId: 'hidden-character', firstMessage: 'secret greeting', chats: [{ id: 'hidden-chat', message: [{ role: 'char', data: 'secret text {{inlay::hidden-image}}' }] }] },
        ],
        characterOrder: [{ id: 'private', name: 'Private', localOnly: true, data: ['hidden-character'] }],
    })
    const key = translationKey('secret greeting')
    const hashed = store.scanContentReferences('translation-cache', [key, 'unrelated'])
    expect(hashed.used).toEqual([true, false])
    const wire = JSON.stringify(hashed)
    for (const value of ['secret', 'hidden', 'private', 'totalMessages', 'keys']) expect(wire).not.toContain(value)
    expect(store.scanContentReferences('inlay', ['hidden-image', 'unused']).used).toEqual([true, false])
})
