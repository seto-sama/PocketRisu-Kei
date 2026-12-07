// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import { openDatabase } from '../sqlite.js'
import { migrateMainDatabase } from './mainDatabaseSchema.js'
import { createAppDataStore } from '../appDataStore.js'
import { CHUNK_MARKER, createChunkStore } from '../chunkStore.js'

afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
})

it('renames a released layout in place, drops duplicate indexes, and compresses chunks', () => {
    vi.stubEnv('TERM', 'dumb')
    const output = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    using db = openDatabase(':memory:')
    db.exec(`
      CREATE TABLE kv (key TEXT PRIMARY KEY, value BLOB NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE app_data_state (id INTEGER PRIMARY KEY, schema_version INTEGER NOT NULL,
        revision INTEGER NOT NULL, initialized INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      INSERT INTO app_data_state VALUES (1, 2, 5, 1, 0);
      CREATE TABLE app_characters (character_id TEXT PRIMARY KEY, position INTEGER NOT NULL UNIQUE,
        payload BLOB NOT NULL, revision INTEGER NOT NULL);
      CREATE TABLE app_chats (character_id TEXT NOT NULL, chat_id TEXT NOT NULL, position INTEGER NOT NULL,
        stub_payload BLOB NOT NULL, content_payload BLOB NOT NULL, content_etag TEXT NOT NULL,
        revision INTEGER NOT NULL, PRIMARY KEY (character_id, chat_id), UNIQUE (character_id, position),
        FOREIGN KEY (character_id) REFERENCES app_characters(character_id) ON DELETE CASCADE);
      CREATE INDEX app_chats_character_order ON app_chats(character_id, position);
      INSERT INTO app_characters VALUES ('c1', 0, x'80', 1);
      INSERT INTO app_chats VALUES ('c1', 'chat1', 0, x'80', x'80', 'e', 1);
      CREATE TABLE chunks (hash TEXT PRIMARY KEY, data BLOB NOT NULL);
      CREATE TABLE manifest_chunks (manifest_key TEXT, seq INTEGER, hash TEXT, PRIMARY KEY (manifest_key, seq));
      CREATE INDEX idx_manifest_hash ON manifest_chunks(hash);
      INSERT INTO chunks VALUES ('h1', x'0102'), ('h2', x'03'), ('h3', zeroblob(4096));
      INSERT INTO manifest_chunks VALUES ('backup', 0, 'h1'), ('backup', 1, 'h2'), ('backup', 2, 'h3');
      CREATE TABLE chunk_store_stats (id INTEGER PRIMARY KEY CHECK (id = 1), chunk_count INTEGER NOT NULL,
        chunk_bytes INTEGER NOT NULL, reclaimable_bytes INTEGER NOT NULL, reclaimable_dirty INTEGER NOT NULL);
      INSERT INTO chunk_store_stats VALUES (1, 3, 4099, 0, 0);
    `)
    db.prepare("INSERT INTO kv (key, value) VALUES ('backup', ?)").run(CHUNK_MARKER)

    migrateMainDatabase(db)
    expect(output).toHaveBeenCalledWith(expect.stringMatching(/Stored chunk compression: 3\/3 processed.*complete/))
    expect(output).toHaveBeenLastCalledWith(expect.stringMatching(/Application schema: 1\/1 processed.*complete/))
    output.mockClear()
    migrateMainDatabase(db)
    expect(output).not.toHaveBeenCalled()
    const chunkStore = createChunkStore(db)
    const store = createAppDataStore(db)

    const objects = db.prepare("SELECT type, name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all()
        .map(row => `${row.type}:${row.name}`)
    expect(objects).toContain('table:bones')
    expect(objects).toContain('index:idx_skeletons_hash')
    expect(objects.filter(name => /app_|chunks|manifest/.test(name))).toEqual([])
    expect(db.prepare('PRAGMA user_version').get().user_version).toBe(1)
    expect(store.getState()).toMatchObject({ revision: 5, initialized: true })
    expect(chunkStore.getValue('backup')).toEqual(Buffer.concat([Buffer.from([1, 2, 3]), Buffer.alloc(4096)]))
    expect(chunkStore.sizeValue('backup')).toBe(4099)
    expect(db.prepare("SELECT codec, LENGTH(data) < 4096 AS smaller FROM bones WHERE hash = 'h3'").get())
        .toEqual({ codec: 1, smaller: 1 })
    expect(db.prepare('SELECT chat_id FROM chats').all()).toEqual([{ chat_id: 'chat1' }])
    expect(db.prepare('SELECT * FROM ossuary_stats').get()).toEqual({
        id: 1,
        chunk_bytes: db.prepare('SELECT SUM(LENGTH(data)) AS n FROM bones').get().n,
        reclaimable_bytes: 0,
        reclaimable_dirty: 1,
    })

    db.exec("DELETE FROM characters WHERE character_id = 'c1'")
    expect(db.prepare('SELECT COUNT(*) AS n FROM chats').get().n).toBe(0)
})
