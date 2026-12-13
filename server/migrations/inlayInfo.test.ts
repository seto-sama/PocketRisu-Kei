import fs from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { openDatabase } from '../sqlite.js'
import { createChunkStore } from '../chunkStore.js'
import { createInlayService } from '../inlay.js'
import { getMimeFromExt } from '../utils/mime.js'
import { migrateInlayInfo } from './inlayInfo.js'
import { spawnServer } from '../testSupport/compat/spawnServer.js'
import { createClient } from '../testSupport/compat/client.js'
import { getAssetDataUrl } from '../../src/ts/storage/assetTransport'

const directories: string[] = []
afterEach(() => {
    vi.restoreAllMocks()
    for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true })
})

function harness() {
    const directory = fs.mkdtempSync(path.join(tmpdir(), 'inlay-info-migration-'))
    directories.push(directory)
    const db = openDatabase(':memory:')
    db.exec('CREATE TABLE kv (key TEXT PRIMARY KEY, value BLOB NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0)')
    const chunks = createChunkStore(db)
    const service = createInlayService({ inlayDir: directory, getVips: vi.fn(), getMimeFromExt })
    const list = (prefix: string) => db.prepare('SELECT key FROM kv WHERE key LIKE ? ORDER BY key')
        .all(prefix + '%').map(row => row.key)
    const migrate = () => migrateInlayInfo({ sqliteDb: db, kvList: list,
        kvGet: chunks.getValue, kvDel: chunks.dropValue, inlayService: service })
    const put = (id: string, value: unknown) => chunks.putValue('inlay_meta/' + id, Buffer.from(JSON.stringify(value)))
    return { db, directory, service, chunks, migrate, put, list }
}

it('moves chunked metadata into the sidecar once, preserves file fields, and removes source KV', async () => {
    const h = harness()
    using db = h.db
    const meta = { createdAt: 1, updatedAt: 2, charId: 'character', chatId: 'chat',
        imageGeneration: { prompt: 'synthetic portrait', negativePrompt: 'blur', seed: 123,
            preset: { tagBundleNames: ['outfit'], sceneName: 'smile' } } }
    await h.service.writeInlayFile('image', 'png', Buffer.from('image'), { name: 'named image', type: 'image', width: 20 })
    h.put('image', meta)
    fs.writeFileSync(path.join(h.directory, 'audio.mp3'), Buffer.from('audio'))
    h.put('audio', { createdAt: 3, updatedAt: 4 })
    h.migrate()
    expect(await h.service.readInlaySidecar('image')).toMatchObject({ name: 'named image', ext: 'png', width: 20, meta })
    expect(h.chunks.getValue('inlay_meta/image')).toBeNull()
    expect(await h.service.readInlaySidecar('audio')).toMatchObject({ ext: 'mp3', type: 'audio', meta: { createdAt: 3 } })
    await h.service.deleteInlayFile('image')
    h.put('image', meta)
    h.migrate()
    expect(h.chunks.getValue('inlay_meta/image')).not.toBeNull()
    expect(fs.existsSync(h.service.getInlaySidecarPath('image'))).toBe(false)
})

it('can resume after a later invalid entry without losing KV data or overwriting an installed sidecar', async () => {
    const h = harness()
    using db = h.db
    h.put('first', { createdAt: 1 })
    h.chunks.putValue('inlay_meta/second', Buffer.from('invalid JSON'))
    expect(() => h.migrate()).toThrow()
    expect(h.chunks.getValue('inlay_meta/first')).not.toBeNull()
    expect(db.prepare('SELECT COUNT(*) AS n FROM data_migrations').get().n).toBe(0)
    await h.service.writeInlaySidecar('first', { meta: { createdAt: 5, updatedAt: 6 } })
    h.put('second', { createdAt: 2 })
    h.migrate()
    expect((await h.service.readInlaySidecar('first')).meta).toMatchObject({ createdAt: 5, updatedAt: 6 })
    expect((await h.service.readInlaySidecar('second')).meta).toMatchObject({ createdAt: 2 })
    expect(h.list('inlay_meta/')).toEqual([])
})

it('keeps the source and clears temporary files when publishing a sidecar fails', () => {
    const h = harness()
    using db = h.db
    h.put('image', { createdAt: 1 })
    const rename = vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => { throw new Error('disk failure') })
    expect(() => h.migrate()).toThrow('disk failure')
    expect(h.chunks.getValue('inlay_meta/image')).not.toBeNull()
    expect(fs.readdirSync(h.directory, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())).toEqual([])
    rename.mockRestore()
    h.migrate()
    expect(h.chunks.getValue('inlay_meta/image')).toBeNull()
})

it('migrates a released KV layout before the server accepts metadata requests', async () => {
    const meta = { createdAt: 1, updatedAt: 2, charId: 'character',
        imageGeneration: { prompt: 'synthetic portrait', negativePrompt: 'blur', seed: 123 } }
    const server = await spawnServer({ seedSave: async saveDir => {
        using db = openDatabase(path.join(saveDir, 'risuai.db'))
        db.exec('CREATE TABLE kv (key TEXT PRIMARY KEY, value BLOB NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0)')
        db.prepare('INSERT INTO kv (key, value) VALUES (?, ?)').run('inlay_meta/image', Buffer.from(JSON.stringify(meta)))
        const directory = path.join(saveDir, 'inlays')
        fs.mkdirSync(directory)
        fs.writeFileSync(path.join(directory, 'image.png'), Buffer.from('image'))
        fs.writeFileSync(path.join(directory, 'image.meta.json'), '{"ext":"png","type":"image","name":"named image"}')
    } })
    try {
        const client = await createClient(server.port, server.password)
        const response = await client.fetch(getAssetDataUrl('inlay_info/image'))
        expect(response.status).toBe(200)
        expect(await response.json()).toMatchObject({ ext: 'png', name: 'named image', meta })
        expect((await client.fetch(getAssetDataUrl('inlay_meta/image'))).status).toBe(400)
    } finally { await server.cleanup() }
})
