import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { request as httpRequest } from 'node:http'
import { copyFileSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { encode, decode } from 'msgpackr'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { getAssetUrl, getAssetDataUrl, decodeAssetBatch } from '../../src/ts/storage/assetTransport'
import { encodeInlayAsset, decodeInlayAsset } from '../../src/ts/storage/inlayTransport'
import { encodeBinaryMessage } from '../../src/ts/network/binaryMessage'
import { MAX_GENERATION_BODY_BYTES } from '../../src/ts/process/revenant/transport/protocol'
import {
    createEntityDelta,
    databaseToEntities,
    databaseToInitialEntities,
    diffEntities,
    entitiesToDatabase,
} from '../../shared/entities.mjs'
import { createDelta } from '../../shared/guardedDelta.mjs'
import { PROXY_PATH, getRealmProxyUrl } from '../../shared/proxy.mjs'
import { pocketKeiVer } from '../../src/ts/version'
import { decodeBackup } from '../testSupport/compat/decode'
import { openDatabase } from '../sqlite.js'
import { createAppDataStore } from '../appDataStore.js'
import { decodeRisuSave } from '../utils/risuSave.js'
import { workingSaveDirArgs } from '../childScripts'

describe('server route composition', () => {
    const characterId = 'route-character'
    const chatId = 'route-chat'
    const inlayBytes = Uint8Array.of(0, 255, 128, 13, 10)
    let child: ChildProcess
    let directory: string
    let base: string
    let headers: Record<string, string>
    let output = ''

    beforeAll(async () => {
        directory = mkdtempSync(join(tmpdir(), 'risu-routes-'))
        mkdirSync(join(directory, 'save'))
        mkdirSync(join(directory, 'dist'))
        writeFileSync(join(directory, 'package.json'), JSON.stringify({ version: pocketKeiVer }))
        writeFileSync(join(directory, 'dist', 'index.html'), '<html><head></head><body>route test</body></html>')
        const entry = resolve('server/server.js')
        child = spawn(process.execPath, [...workingSaveDirArgs, '-e', `
            const http = require('node:http');
            const nativeFetch = globalThis.fetch;
            globalThis.fetch = (input, init) => {
                if (String(input) === 'https://api.github.com/repos/seto-sama/PocketRisu-Kei/releases/latest') {
                    return Promise.resolve(new Response(JSON.stringify({ tag_name: ${JSON.stringify(`kei-v${pocketKeiVer}`)} }), { status: 200 }));
                }
                if (String(input) === 'https://sv.risuai.xyz/proxy-test') {
                    return Promise.resolve(new Response('realm-proxy'.repeat(256), {
                        headers: { 'content-type': 'text/plain', 'cache-control': 'public, max-age=60' },
                    }));
                }
                return nativeFetch(input, init);
            };
            const listen = http.Server.prototype.listen;
            http.Server.prototype.listen = function (...args) {
                this.once('listening', () => process.send({ port: this.address().port }));
                return listen.apply(this, args);
            };
            require(${JSON.stringify(entry)});
        `], {
            cwd: directory,
            env: { ...process.env, PORT: '0', RISU_TUNNEL_DISABLED: 'true', SQLITE_TMPDIR: join(directory, 'save'), RISU_BACKUP_UPLOAD_STALL_MS: '1500' },
            stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        })
        child.stdout!.on('data', data => { output += data })
        child.stderr!.on('data', data => { output += data })
        const port = await new Promise<number>((resolvePort, reject) => {
            child.once('message', (message: { port: number }) => resolvePort(message.port))
            child.once('error', reject)
            child.once('exit', code => reject(new Error(`Server exited (${code}): ${output}`)))
        })
        base = `http://127.0.0.1:${port}`
        const setupToken = await new Promise<string>((resolveToken, reject) => {
            const timer = setTimeout(() => reject(new Error(`Setup link was not logged: ${output}`)), 10_000)
            const find = () => {
                const match = /#setup=([0-9a-f]{64})/.exec(output)
                if (!match) return
                clearTimeout(timer)
                child.stdout!.off('data', find)
                resolveToken(match[1])
            }
            child.stdout!.on('data', find)
            find()
        })
        const setup = await fetch(base + '/api/auth/set-password', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ password: 'route-test-password', setupToken }),
        })
        expect(setup.status).toBe(200)
        const login = await fetch(base + '/api/auth/login', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ password: 'route-test-password' }),
        })
        expect(login.status).toBe(200)
        headers = { 'risu-auth': (await login.json()).token, 'x-sync-client-id': 'route-test' }
        const initialDatabase = {
            characters: [{
                chaId: characterId,
                chats: [{ id: chatId, message: [
                    { chatId: 'route-message-1', role: 'user', data: 'hello' },
                    { chatId: 'route-message-2', role: 'char', data: 'answer' },
                ] }],
            }],
            pluginCustomStorage: {
                'transport-test/json-string': '{ "id": 9007199254740993, "prompt": "keep this JSON text" }\n',
                'transport-test/scalar': 17,
                'transport-test/object': { enabled: true, values: ['한글', 3] },
            },
        }
        const initialized = await fetch(base + '/api/cosmos/initialize', {
            method: 'POST', headers: { ...headers, 'content-type': 'application/octet-stream' },
            body: encode({ ...databaseToInitialEntities(initialDatabase), expectedRevision: 0 }),
        })
        expect(initialized.status, await initialized.text()).toBe(200)
    }, 30_000)

    afterAll(async () => {
        if (child && child.exitCode === null && child.signalCode === null) {
            const exit = await new Promise(resolveExit => {
                child.once('exit', (code, signal) => resolveExit({ code, signal }))
                child.kill(process.platform === 'win32' ? 'SIGTERM' : 'SIGHUP')
            })
            expect(exit).toEqual({ code: 0, signal: null })
        }
        if (directory) rmSync(directory, { recursive: true, force: true })
    })

    const chatPath = () => `${base}/api/chat-content/${characterId}/0`
    const chatHeaders = () => ({ ...headers, 'x-chat-id': chatId })

    async function readEntityBootstrap({ binary = false, extraHeaders = {} }: {
        binary?: boolean
        extraHeaders?: Record<string, string>
    } = {}) {
        const response = await fetch(base + '/api/cosmos/bootstrap', {
            headers: {
                ...headers,
                ...extraHeaders,
                ...(binary ? { accept: 'application/octet-stream' } : {}),
            },
        })
        expect(response.status, await response.clone().text()).toBe(200)
        if (binary) {
            expect(response.headers.get('content-type')).toContain('application/octet-stream')
            return decode(new Uint8Array(await response.arrayBuffer())) as any
        }
        return response.json() as Promise<any>
    }

    async function readEntityDatabase(extraHeaders: Record<string, string> = {}) {
        return entitiesToDatabase((await readEntityBootstrap({ extraHeaders })).entries)
    }

    async function patchEntitySnapshot(before: any, after: any, {
        binary = false,
        extraHeaders = {},
    }: { binary?: boolean; extraHeaders?: Record<string, string> } = {}) {
        const operations = diffEntities(databaseToEntities(before), databaseToEntities(after))
        const requestHeaders = {
            ...headers,
            ...extraHeaders,
            'content-type': binary ? 'application/octet-stream' : 'application/json',
        }
        return fetch(base + '/api/cosmos/batch', {
            method: 'PATCH',
            headers: requestHeaders,
            body: binary ? encode({ operations }) : JSON.stringify({ operations }),
        })
    }

    async function readChat() {
        const response = await fetch(chatPath(), { headers: chatHeaders() })
        expect(response.status).toBe(200)
        return decode(new Uint8Array(await response.arrayBuffer()))
    }

    it('serves native bootstrap and scoped guarded entity batches', async () => {
        const bootstrap = await readEntityBootstrap({ binary: true })
        const target = { kind: 'settings' }
        const settings = bootstrap.entries.find((entry: any) => entry.target.kind === 'settings').value
        const next = { ...settings, syntheticEntitySetting: 'saved' }
        const write = await fetch(base + '/api/cosmos/batch', {
            method: 'PATCH', headers: { ...headers, 'content-type': 'application/octet-stream' },
            body: encode({ operations: [{ target, changes: createEntityDelta(settings, next, target) }] }),
        })
        expect(write.status).toBe(200)
        const read = await fetch(base + '/api/cosmos/read', {
            method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
            body: JSON.stringify({ targets: [target] }),
        })
        expect((await read.json()).entries[0].value.syntheticEntitySetting).toBe('saved')
        const cleanup = await fetch(base + '/api/cosmos/batch', {
            method: 'PATCH', headers: { ...headers, 'content-type': 'application/octet-stream' },
            body: encode({ operations: [{ target, changes: createEntityDelta(next, settings, target) }] }),
        })
        expect(cleanup.status).toBe(200)
    })

    it.each(['GET', 'PATCH', 'PUT'])('removes the legacy database %s endpoint', async method => {
        const response = await fetch(base + '/api/database', {
            method, headers: { ...headers, 'content-type': 'application/json' },
            ...(method === 'GET' ? {} : { body: '{}' }),
        })
        expect(response.status).toBe(404)
    })

    const patchChat = (before: any, after: any) => fetch(chatPath(), {
        method: 'PATCH', headers: { ...chatHeaders(), 'content-type': 'application/json' },
        body: JSON.stringify({ changes: createDelta(before, after) }),
    })

    async function writeInlay(id: string) {
        const response = await fetch(base + getAssetDataUrl(`inlay/${id}`), {
            method: 'PUT', headers: {
                ...headers,
                'content-type': 'application/octet-stream',
            },
            body: encodeInlayAsset({ ext: 'png', name: '이미지', type: 'image', mime: 'image/png' }, inlayBytes),
        })
        expect(response.status, await response.text()).toBe(200)
    }

    it('serves feature routes, retains authentication and exposes the same live auth state', async () => {
        const page = await fetch(base)
        const pageHtml = await page.text()
        expect(pageHtml).toContain('globalThis.__NODE__ = true')
        expect(pageHtml).toContain('globalThis.__PRIVACY_GUARD__ = false')
        expect(page.headers.get('cache-control')).toContain('no-store')
        for (const path of ['/api/auth/active-devices', '/api/logs', '/api/logs/requests', '/api/logs/usage', '/api/backup/settings', '/api/bookmarks', '/api/tunnel/status', '/api/system/update-check']) {
            const response = await fetch(base + path, { headers })
            expect(response.status, path + ': ' + await response.text()).toBe(200)
        }
        const unauthorized = await fetch(base + getAssetDataUrl('assets/test'))
        expect(unauthorized.status).toBe(401)
        expect(await unauthorized.json()).toMatchObject({ code: 'AUTH_REQUIRED' })
        const invalidAssetPath = await fetch(base + '/api/assets/__password/data', { headers })
        expect(invalidAssetPath.status).toBe(400)
        expect(await invalidAssetPath.json()).toMatchObject({ code: 'INVALID_FILE_PATH' })
        const session = await fetch(base + '/api/auth/session', { method: 'POST', headers })
        expect(session.status).toBe(200)
        const restored = await fetch(base + '/api/auth/test', { headers: { cookie: session.headers.get('set-cookie')!.split(';')[0] } })
        expect((await restored.json()).status).toBe('success')
    })

    it('patches backup settings independently and rejects invalid patches without partial writes', async () => {
        const request = (patch: object) => fetch(base + '/api/backup/settings', {
            method: 'PATCH', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(patch),
        })
        const read = async () => (await fetch(base + '/api/backup/settings', { headers })).json()
        const configuration = ({ snapshots, ...settings }: any) => ({ ...settings,
            snapshots: { maxCount: snapshots.maxCount, maxBytes: snapshots.maxBytes },
        })
        const original = await read()
        try {
            const changed = await request({ bootReminder: true, schedule: { enabled: true, serverDays: 7, snapshotDays: 3 } })
            expect(changed.status, await changed.clone().text()).toBe(200)
            const independent = await Promise.all([
                request({ schedule: { serverDays: 14 } }), request({ schedule: { snapshotDays: 5 } }),
            ])
            expect(independent.map(response => response.status)).toEqual([200, 200])
            const expected = await read()
            expect(configuration(expected)).toEqual(configuration({ ...original, bootReminder: true,
                schedule: { enabled: true, serverDays: 14, snapshotDays: 5 } }))
            for (const invalid of [
                { schedule: { serverDays: 1.5 } }, { snapshots: { maxCount: 0 } },
                { directory: { path: join(directory, 'server', 'forbidden') } }, { unknown: true },
            ]) {
                const rejected = await request({ bootReminder: false, ...invalid })
                expect(rejected.status, await rejected.text()).toBe(400)
                expect(configuration(await read())).toEqual(configuration(expected))
            }
            const limited = await request({ snapshots: { maxCount: 10 } })
            expect(limited.status).toBe(200)
            expect(await limited.json()).toMatchObject({ removed: expect.any(Number), snapshots: {
                maxCount: 10, maxBytes: original.snapshots.maxBytes, bounds: original.snapshots.bounds,
            } })
            const customDirectory = { path: join(directory, 'data', 'backups') }
            const moved = await request({ directory: customDirectory })
            expect(moved.status, await moved.clone().text()).toBe(200)
            const expectedDirectory = { ...customDirectory, default: original.directory.default, isDefault: false }
            expect((await moved.json()).directory).toEqual(expectedDirectory)
            expect((await read()).directory).toEqual(expectedDirectory)
        } finally {
            const restored = await request({ bootReminder: original.bootReminder, schedule: original.schedule,
                directory: { path: original.directory.path },
                snapshots: { maxCount: original.snapshots.maxCount, maxBytes: original.snapshots.maxBytes } })
            expect(restored.status, await restored.text()).toBe(200)
        }
    })

    it('uses one snapshot resource for creation, notes, listing, restoration and deletion', async () => {
        const call = (path = '', method = 'GET', body?: object) => fetch(base + '/api/backup/snapshots' + path, {
            method, headers: { ...headers, 'content-type': 'application/json' },
            ...(body ? { body: JSON.stringify(body) } : {}),
        })
        const before = await readEntityDatabase()
        const created = await call('', 'POST', { note: 'captured' })
        expect(created.status, await created.clone().text()).toBe(200)
        const { snapshot } = await created.json()
        expect(snapshot).toMatchObject({ kind: 'manual', id: expect.stringMatching(/^dbbackup-\d+\.bin$/), note: 'captured' })
        const target = '/' + snapshot.kind + '/' + snapshot.id
        expect((await (await call('?kind=manual')).json()).snapshots).toContainEqual(snapshot)
        const updated = await call(target, 'PATCH', { note: ' updated ' })
        expect(await updated.json()).toMatchObject({ snapshot: { ...snapshot, note: 'updated' } })
        expect((await call(target, 'PATCH', {})).status).toBe(400)
        expect((await call('/unsupported/' + snapshot.id, 'DELETE')).status).toBe(400)
        const changed = await patchEntitySnapshot(before, { ...before, globalNote: 'after snapshot' })
        expect(changed.status).toBe(200)
        expect((await call(target + '/restore', 'POST')).status).toBe(200)
        expect(await readEntityDatabase()).toEqual(before)
        expect((await call(target, 'DELETE')).status).toBe(200)
        expect((await (await call('?kind=manual')).json()).snapshots).not.toContainEqual(expect.objectContaining({ id: snapshot.id }))
        expect((await call(target + '/restore', 'POST')).status).toBe(404)
    })

    it('updates server backup notes on the file resource and removes them with the file', async () => {
        const filename = 'risu-backup-123.bin'
        writeFileSync(join(directory, 'backups', filename), Buffer.from('synthetic backup'))
        const target = base + '/api/backup/server/' + filename
        const patch = (body: object) => fetch(target, { method: 'PATCH',
            headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) })
        const updated = await patch({ note: ' saved note ' })
        expect(updated.status, await updated.clone().text()).toBe(200)
        expect(await updated.json()).toEqual({ note: 'saved note' })
        expect((await patch({})).status).toBe(400)
        const list = await fetch(base + '/api/backup/server/list', { headers })
        expect((await list.json()).backups).toContainEqual(expect.objectContaining({ filename, note: 'saved note' }))
        expect((await fetch(target, { method: 'DELETE', headers })).status).toBe(200)
        expect((await patch({ note: 'gone' })).status).toBe(404)
    })

    it('requires authentication for backup reads and a sync identity for all backup state writes', async () => {
        for (const path of ['/api/backup/settings', '/api/backup/snapshots']) {
            expect((await fetch(base + path)).status).toBe(401)
        }
        for (const [method, path] of [
            ['PATCH', '/api/backup/settings'], ['POST', '/api/backup/snapshots'],
            ['PATCH', '/api/backup/server/risu-backup-1.bin'],
            ['DELETE', '/api/backup/snapshots/manual/dbbackup-1.bin'],
            ['PATCH', '/api/backup/snapshots/manual/dbbackup-1.bin'],
            ['POST', '/api/backup/snapshots/manual/dbbackup-1.bin/restore'],
        ]) {
            expect((await fetch(base + path, { method })).status).toBe(401)
            const noIdentity = await fetch(base + path, { method, headers: { 'risu-auth': headers['risu-auth'] } })
            expect(noIdentity.status).toBe(400)
            expect(await noIdentity.json()).toMatchObject({ code: 'SYNC_CLIENT_ID_REQUIRED' })
        }
    })

    it('mounts anonymous Realm paths without compressing proxied responses and keeps general requests authenticated', async () => {
        const response = await fetch(base + getRealmProxyUrl('/proxy-test'), {
            headers: { 'accept-encoding': 'gzip' },
        })
        expect(response.status).toBe(200)
        expect(response.headers.get('content-encoding')).toBeNull()
        expect(response.headers.get('cache-control')).toBe('public, max-age=60')
        expect(await response.text()).toBe('realm-proxy'.repeat(256))
        expect((await fetch(base + PROXY_PATH)).status).toBe(401)
    })

    it('round-trips native preset files through the mounted authenticated routes', async () => {
        const value = { name: '서버 프리셋', mainPrompt: 'Keep this prompt.' }
        const options = { method: 'POST', headers: { ...headers, 'content-type': 'application/octet-stream' } }
        const unauthorized = await fetch(base + '/api/file-formats/preset/encode', {
            ...options, headers: { 'content-type': 'application/octet-stream' }, body: encode(value),
        })
        expect(unauthorized.status).toBe(401)
        const encoded = await fetch(base + '/api/file-formats/preset/encode', { ...options, body: encode(value) })
        expect(encoded.status).toBe(200)
        const decoded = await fetch(base + '/api/file-formats/preset/decode', {
            ...options, body: new Uint8Array(await encoded.arrayBuffer()),
        })
        expect(decoded.status).toBe(200)
        expect(decode(new Uint8Array(await decoded.arrayBuffer()))).toEqual(value)
    })

    it('authenticates thought context queries and returns an empty result for unknown responses', async () => {
        const request = { method: 'POST', body: JSON.stringify({ responseIds: ['unknown'], adapterKind: 'google-gemini', model: 'gemini' }) }
        const unauthenticated = await fetch(base + '/api/logs/provider-contexts/query', {
            ...request, headers: { 'content-type': 'application/json' },
        })
        expect(unauthenticated.status).toBe(401)
        const response = await fetch(base + '/api/logs/provider-contexts/query', { ...request, headers: { ...headers, 'content-type': 'application/json' } })
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ records: [] })
    })

    it('mounts the drive with server login and cookie downloads while keeping mutations JWT-only', async () => {
        const uploadUrl = base + '/api/drive/file?name=shared.bin'
        const upload = await fetch(uploadUrl, {
            method: 'PUT', headers: { ...headers, 'content-type': 'application/octet-stream' }, body: Uint8Array.of(0, 128, 255),
        })
        expect(upload.status).toBe(201)
        const listing = await fetch(base + '/api/drive', { headers })
        expect((await listing.json()).entries).toEqual([expect.objectContaining({ name: 'shared.bin', size: 3 })])
        const session = await fetch(base + '/api/auth/session', { method: 'POST', headers })
        const cookie = session.headers.get('set-cookie')!.split(';')[0]
        const download = await fetch(base + '/api/drive/download?path=shared.bin', { headers: { cookie } })
        expect(download.status).toBe(200)
        expect(new Uint8Array(await download.arrayBuffer())).toEqual(Uint8Array.of(0, 128, 255))
        expect((await fetch(base + '/api/drive/download?path=shared.bin')).status).toBe(401)
        const cookieMutation = await fetch(base + '/api/drive/rename', {
            method: 'PATCH', headers: { cookie, 'content-type': 'application/json' },
            body: JSON.stringify({ path: 'shared.bin', name: 'changed.bin' }),
        })
        expect(cookieMutation.status).toBe(401)

        const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l7sAAAAASUVORK5CYII=', 'base64')
        expect((await fetch(base + '/api/drive/file?name=portrait.png', {
            method: 'PUT', headers: { ...headers, 'content-type': 'application/octet-stream' }, body: image,
        })).status).toBe(201)
        const thumbnail = await fetch(base + '/api/drive/thumbnail?path=portrait.png', { headers: { cookie } })
        expect(thumbnail.status).toBe(200)
        expect(thumbnail.headers.get('content-type')).toContain('image/webp')
        expect(Buffer.from(await thumbnail.arrayBuffer()).subarray(8, 12).toString()).toBe('WEBP')
        // Character JPEGs append a charx archive after the image data.
        const characterJpeg = Buffer.concat([
            Buffer.from('/9j/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/wAALCAABAAEBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/APP6/9k=', 'base64'),
            Buffer.from('504b0506000000000000000000000000000000000000', 'hex'),
        ])
        await fetch(base + '/api/drive/file?name=character.jpg', {
            method: 'PUT', headers: { ...headers, 'content-type': 'application/octet-stream' }, body: characterJpeg,
        })
        expect((await fetch(base + '/api/drive/thumbnail?path=character.jpg', { headers: { cookie } })).status).toBe(200)
        await fetch(base + '/api/drive/file?name=disguised.png', {
            method: 'PUT', headers: { ...headers, 'content-type': 'application/octet-stream' },
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>',
        })
        expect((await fetch(base + '/api/drive/thumbnail?path=disguised.png', { headers: { cookie } })).status).toBe(204)
    })

    it('clears request payloads separately from metadata', async () => {
        execFileSync(process.execPath, [...workingSaveDirArgs, '-e', `
            const logs = require(process.argv[1]);
            logs.addRequestLog({
                id: 'scoped-clear', timestamp: 100, date: 'test',
                url: 'https://provider.test/chat/completions',
                body: JSON.stringify({ model: 'gemini-test' }), header: '{}', response: 'answer',
                success: true, chatId: 'response-id',
            });
        `, resolve('server/logs/requestLogs.js')], { cwd: directory })

        const initial = await fetch(base + '/api/logs/requests/scoped-clear', { headers })
        expect(initial.status).toBe(200)
        expect((await initial.json()).content).toMatchObject({
            model: 'gemini-test', response: 'answer', payloadAvailable: true,
        })

        const withoutScope = await fetch(base + '/api/logs/requests', { method: 'DELETE', headers })
        expect(withoutScope.status).toBe(400)
        const payloads = await fetch(base + '/api/logs/requests?scope=payload', { method: 'DELETE', headers })
        expect(payloads.status).toBe(200)
        const retained = await fetch(base + '/api/logs/requests/scoped-clear', { headers })
        expect(retained.status).toBe(200)
        expect((await retained.json()).content).toMatchObject({
            id: 'scoped-clear', model: 'gemini-test', chatId: 'response-id',
            body: '', header: '', response: '', payloadAvailable: false,
        })
        const list = await fetch(base + '/api/logs/requests', { headers })
        expect((await list.json()).content).toEqual([expect.objectContaining({ id: 'scoped-clear' })])

        const all = await fetch(base + '/api/logs/requests?scope=all', { method: 'DELETE', headers })
        expect(all.status).toBe(200)
        const removed = await fetch(base + '/api/logs/requests/scoped-clear', { headers })
        expect(removed.status).toBe(404)
        const empty = await fetch(base + '/api/logs/requests', { headers })
        expect(await empty.json()).toMatchObject({ content: [], total: 0 })
    })

    it('authenticates and validates request script quota updates', async () => {
        const mebibyte = 1024 * 1024
        const defaultLimit = 256 * mebibyte
        const limitUrl = base + '/api/logs/requests/limits'
        const initial = await fetch(base + '/api/logs/requests', { headers })
        expect(initial.status).toBe(200)
        expect((await initial.json()).storage).toMatchObject({ maxBytes: defaultLimit })

        const unauthorized = await fetch(limitUrl, {
            method: 'PUT', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ maxBytes: 2 * mebibyte }),
        })
        expect(unauthorized.status).toBe(401)
        const missingSyncClient = await fetch(limitUrl, {
            method: 'PUT', headers: { 'risu-auth': headers['risu-auth'], 'content-type': 'application/json' },
            body: JSON.stringify({ maxBytes: 2 * mebibyte }),
        })
        expect(missingSyncClient.status).toBe(400)

        for (const maxBytes of [mebibyte - 1, Number.MAX_SAFE_INTEGER + 1]) {
            const invalid = await fetch(limitUrl, {
                method: 'PUT', headers: { ...headers, 'content-type': 'application/json' },
                body: JSON.stringify({ maxBytes }),
            })
            expect(invalid.status).toBe(400)
        }
        const afterInvalid = await fetch(base + '/api/logs/requests', { headers })
        expect((await afterInvalid.json()).storage).toMatchObject({ maxBytes: defaultLimit })

        const changed = await fetch(limitUrl, {
            method: 'PUT', headers: { ...headers, 'content-type': 'application/json' },
            body: JSON.stringify({ maxBytes: 2 * mebibyte }),
        })
        expect(changed.status).toBe(200)
        expect(await changed.json()).toMatchObject({
            maxBytes: 2 * mebibyte,
            minBytes: mebibyte,
            currentBytes: expect.any(Number),
        })
        const persisted = await fetch(base + '/api/logs/requests', { headers })
        expect((await persisted.json()).storage).toMatchObject({ maxBytes: 2 * mebibyte })

        const restored = await fetch(limitUrl, {
            method: 'PUT', headers: { ...headers, 'content-type': 'application/json' },
            body: JSON.stringify({ maxBytes: defaultLimit }),
        })
        expect(restored.status).toBe(200)
    })

    it.each([
        { key: 'assets/삭제 &.bin', body: Buffer.from(inlayBytes), decode: (bytes: Uint8Array) => bytes, expected: inlayBytes },
        { key: 'inlay/delete-test', body: encodeInlayAsset({ ext: 'png', name: '이미지', type: 'image', mime: 'image/png' }, inlayBytes),
            decode: decodeInlayAsset, expected: { bytes: inlayBytes, metadata: { ext: 'png', name: '이미지', type: 'image', mime: 'image/png' } } },
        { key: 'inlay_info/delete-sidecar', body: Buffer.from('{"ext":"png","name":"sidecar","type":"image"}'),
            decode: (bytes: Uint8Array) => JSON.parse(Buffer.from(bytes).toString()), expected: { ext: 'png', name: 'sidecar', type: 'image' } },
    ])('reads and deletes stored assets consistently in single and batch requests: $key', async ({ key, body, decode, expected }) => {
        const dataUrl = base + getAssetDataUrl(key)
        const written = await fetch(dataUrl, { method: 'PUT', headers: { ...headers, 'content-type': 'application/octet-stream' }, body })
        expect(written.status, await written.text()).toBe(200)
        const read = await fetch(dataUrl, { headers })
        expect(read.status).toBe(200)
        const stored = new Uint8Array(await read.arrayBuffer())
        expect(decode(stored)).toEqual(expected)
        const batch = await fetch(base + '/api/assets/batch', { method: 'POST',
            headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify([key]) })
        expect(batch.status).toBe(200)
        expect(decodeAssetBatch(new Uint8Array(await batch.arrayBuffer()))).toEqual([{ key, value: stored }])
        expect((await fetch(base + getAssetUrl(key), { method: 'DELETE', headers })).status).toBe(200)
        expect((await fetch(dataUrl, { headers })).status).toBe(204)
    })

    it('requires JWT and sync identity for deletion and never deletes through the retired GET endpoint', async () => {
        const key = 'assets/keep-until-delete'
        const dataUrl = base + getAssetDataUrl(key)
        expect((await fetch(dataUrl, { method: 'PUT', headers: { ...headers, 'content-type': 'application/octet-stream' },
            body: inlayBytes })).status).toBe(200)
        const session = await fetch(base + '/api/auth/session', { method: 'POST', headers })
        const cookie = session.headers.get('set-cookie')!.split(';')[0]
        for (const method of ['GET', 'HEAD']) {
            const retired = await fetch(base + '/api/assets/remove', { method,
                headers: { ...headers, cookie, 'file-path': Buffer.from(key).toString('hex') } })
            expect(retired.status).toBe(400)
        }
        const url = base + getAssetUrl(key)
        for (const auth of [{}, { cookie, 'x-sync-client-id': 'cookie-only' }]) {
            expect((await fetch(url, { method: 'DELETE', headers: auth })).status).toBe(401)
        }
        const noIdentity = await fetch(url, { method: 'DELETE', headers: { 'risu-auth': headers['risu-auth'] } })
        expect(noIdentity.status).toBe(400)
        expect(await noIdentity.json()).toMatchObject({ code: 'SYNC_CLIENT_ID_REQUIRED' })
        expect(new Uint8Array(await (await fetch(dataUrl, { headers })).arrayBuffer())).toEqual(inlayBytes)
        expect((await fetch(url, { method: 'DELETE', headers })).status).toBe(200)
    })

    it('lists and searches assets using query parameters', async () => {
        for (const [name, value] of [['one', { name: '한글 & name' }], ['two', { name: 'other' }]] as const) {
            expect((await fetch(base + getAssetDataUrl(`query-assets/${name}`), { method: 'PUT',
                headers: { ...headers, 'content-type': 'application/octet-stream' }, body: JSON.stringify(value) })).status).toBe(200)
        }
        const query = new URLSearchParams({ prefix: 'query-assets/', q: '한글 &', field: 'name', caseSensitive: '1',
            order: 'updated-desc', limit: '1', offset: '0', withBytes: '1' })
        const result = await fetch(base + '/api/assets?' + query, { headers })
        expect(result.status).toBe(200)
        expect(await result.json()).toMatchObject({ content: ['query-assets/one'], total: 2, matched: 1, bytes: expect.any(Number) })
    })

    it('restores database and inlay data through the mounted backup routes', async () => {
        await writeInlay('backup-test')
        const chat = await readChat()
        const exported = await fetch(base + '/api/backup/export', { headers })
        expect(exported.status).toBe(200)
        const bytes = new Uint8Array(await exported.arrayBuffer())
        expect((await patchChat(chat, { ...chat, message: [] })).status).toBe(200)
        const restored = await fetch(base + '/api/backup/import', {
            method: 'POST', headers: { ...headers, 'content-type': 'application/octet-stream' }, body: bytes,
        })
        expect(restored.status, await restored.text()).toBe(200)
        expect((await readChat()).message).toEqual(chat.message)
        const read = await fetch(base + getAssetDataUrl('inlay/backup-test'), { headers })
        expect(read.status).toBe(200)
        expect(decodeInlayAsset(new Uint8Array(await read.arrayBuffer())).bytes).toEqual(inlayBytes)
    })

    it('cuts off a stalled backup upload and accepts the next import', async () => {
        const exported = await fetch(base + '/api/backup/export', { headers })
        expect(exported.status).toBe(200)
        const bytes = Buffer.from(await exported.arrayBuffer())
        const target = new URL(base + '/api/backup/import')
        const stalled = httpRequest({
            host: target.hostname, port: target.port, path: target.pathname, method: 'POST',
            headers: { ...headers, 'content-type': 'application/octet-stream', 'content-length': String(bytes.length) },
        })
        const ended = new Promise<string>(resolve => {
            stalled.once('response', response => {
                response.resume()
                response.once('end', () => resolve(`response ${response.statusCode}`))
                response.once('error', () => resolve('closed'))
                response.once('aborted', () => resolve('closed'))
            })
            stalled.once('error', () => resolve('closed'))
        })
        // Half the body, then silence: a client that vanished without closing.
        stalled.write(bytes.subarray(0, Math.floor(bytes.length / 2)))

        expect(await ended).toBe('closed')
        // The server finishes its staging cleanup after the socket closes.
        await vi.waitFor(async () => {
            const restored = await fetch(base + '/api/backup/import', {
                method: 'POST', headers: { ...headers, 'content-type': 'application/octet-stream' }, body: bytes,
            })
            expect(restored.status, await restored.text()).toBe(200)
        }, { timeout: 10_000, interval: 200 })
    }, 20_000)

    it('exports the numeric preset index and restores it as the canonical preset ID', async () => {
        const initial = await readEntityDatabase()
        const withPresets = {
            ...initial,
            botPresets: [{ id: 'route-preset-a', name: 'A' }, { id: 'route-preset-b', name: 'B' }],
            activePromptPresetId: 'route-preset-b',
        }
        const save = async (database: any) => patchEntitySnapshot(initial, database)

        expect((await save(withPresets)).status).toBe(200)
        const exported = await fetch(base + '/api/backup/export', { headers })
        expect(exported.status).toBe(200)
        const backup = Buffer.from(await exported.arrayBuffer())
        const databaseEntry = decodeBackup(backup).find(entry => entry.name === 'database.risudat')!
        const portable = await decodeRisuSave(databaseEntry.data)
        expect(portable.botPresetsId).toBe(1)
        expect(portable).not.toHaveProperty('activePromptPresetId')

        const changed = await readEntityDatabase()
        expect((await patchEntitySnapshot(changed, {
            ...changed, activePromptPresetId: 'route-preset-a',
        })).status).toBe(200)

        const restored = await fetch(base + '/api/backup/import', {
            method: 'POST', headers: { ...headers, 'content-type': 'application/octet-stream' }, body: backup,
        })
        expect(restored.status, await restored.text()).toBe(200)
        const installed = await readEntityDatabase()
        expect(installed.activePromptPresetId).toBe('route-preset-b')
        expect(installed).not.toHaveProperty('botPresetsId')
    })

    it('serves backup and original asset downloads through the session cookie', async () => {
        await writeInlay('download-test')
        const session = await fetch(base + '/api/auth/session', {
            method: 'POST', headers: { 'risu-auth': headers['risu-auth'] },
        })
        expect(session.status).toBe(200)
        const cookie = session.headers.get('set-cookie')!.split(';')[0]
        const name = 'risu-backup-1700000000000.bin'
        mkdirSync(join(directory, 'backups'), { recursive: true })
        writeFileSync(join(directory, 'backups', name), Uint8Array.of(0, 128, 255))
        const paths = ['/api/backup/export', `/api/backup/server/download/${name}`]
        for (const path of paths) {
            const response = await fetch(base + path, { headers: { cookie } })
            expect(response.status, path).toBe(200)
            expect(response.headers.get('content-disposition')).toContain('attachment')
            const bytes = new Uint8Array(await response.arrayBuffer())
            if (path.includes('/export')) {
                expect(bytes.byteLength).toBeGreaterThan(0)
            } else {
                expect(bytes).toEqual(Uint8Array.of(0, 128, 255))
            }
            for (const invalid of [{}, { cookie: 'risu-session=invalid' }]) {
                const refused = await fetch(base + path, { headers: invalid })
                expect(refused.status, path).toBe(401)
            }
        }
        const headerDownload = await fetch(base + paths[1], { headers: { ...headers, cookie: 'risu-session=invalid' } })
        expect(headerDownload.status).toBe(200)
        await headerDownload.arrayBuffer()

        const assetPath = `/api/assets/${Buffer.from('inlay/download-test').toString('hex')}`
        const assetDownload = await fetch(base + assetPath + '?download=1&filename=' + encodeURIComponent('한글.png'), { headers: { cookie } })
        expect(assetDownload.status).toBe(200)
        expect(assetDownload.headers.get('content-disposition')).toContain(`filename*=UTF-8''${encodeURIComponent('한글.png')}`)
        expect(assetDownload.headers.get('content-type')).toContain('image/png')
        expect(new Uint8Array(await assetDownload.arrayBuffer())).toEqual(inlayBytes)
        const fallbackDownload = await fetch(base + assetPath + '?download=1', { headers: { cookie } })
        expect(fallbackDownload.headers.get('content-disposition')).toContain('download-test.png')
        await fallbackDownload.arrayBuffer()
        const preview = await fetch(base + assetPath, { headers: { cookie } })
        expect(preview.headers.get('content-disposition')).toBeNull()
        await preview.arrayBuffer()
        const missingAsset = await fetch(base + `/api/assets/${Buffer.from('inlay/missing').toString('hex')}?download=1`, { headers: { cookie } })
        expect(missingAsset.status).toBe(404)
        expect(missingAsset.headers.get('content-disposition')).toBeNull()
        const mutation = await fetch(base + `/api/backup/server/${name}`, { method: 'DELETE', headers: { cookie } })
        expect(mutation.status).toBe(401)
    })

    it('returns stable codes for user-facing auth and backup errors', async () => {
        const login = await fetch(base + '/api/auth/login', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ password: 'wrong-password' }),
        })
        expect(login.status).toBe(401)
        expect(await login.json()).toMatchObject({
            code: 'AUTH_INVALID_PASSWORD',
            error: 'Wrong password.',
        })

        const restore = await fetch(base + '/api/backup/server/restore', {
            method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
            body: JSON.stringify({ filename: 'risu-backup-1.bin' }),
        })
        expect(restore.status).toBe(404)
        expect(await restore.json()).toMatchObject({
            code: 'BACKUP_NOT_FOUND',
            error: 'The backup file could not be found.',
        })
    })

    it.each([
        { name: 'JSON generation request', path: '/api/generation/kometes', type: 'application/json', body: JSON.stringify({ url: 'https://provider.test' }), status: 415 },
        { name: 'truncated generation envelope', path: '/api/generation/kometes', type: 'application/octet-stream', body: Uint8Array.of(0, 0, 0, 8), status: 400 },
        { name: 'oversized generation data', path: '/api/generation/kometes', type: 'application/octet-stream', body: encodeBinaryMessage({}, new Uint8Array(MAX_GENERATION_BODY_BYTES + 1)), status: 413 },
        { name: 'malformed inlay envelope', path: getAssetDataUrl('inlay/invalid'), method: 'PUT', type: 'application/octet-stream', body: Uint8Array.of(0, 0, 0, 8), status: 400 },
    ])('keeps route-specific parsing: $name', async ({ path, type, body, status, method = 'POST' }) => {
        const response = await fetch(base + path, {
            method, headers: { ...headers, 'content-type': type },
            body: body as BodyInit,
        })
        expect(response.status, await response.text()).toBe(status)
    })

    it('merges independent message changes and rejects overlapping edits over HTTP', async () => {
        const initial = await readChat()
        const chat = { ...initial, message: [{ chatId: 'old', role: 'user', data: 'original' }] }
        expect((await patchChat(initial, chat)).status).toBe(200)
        const reply = { chatId: 'reply', role: 'char', data: 'reply' }
        expect((await patchChat(chat, { ...chat, message: [...chat.message, reply] })).status).toBe(200)
        expect((await patchChat(chat, { ...chat, message: [] })).status).toBe(200)
        const canonical = await readChat()
        expect(canonical.message).toEqual([reply])
        expect((await patchChat(canonical, { ...canonical, message: [{ ...reply, data: 'first edit' }] })).status).toBe(200)
        const conflict = await patchChat(canonical, { ...canonical, message: [{ ...reply, data: 'second edit' }] })
        expect(conflict.status).toBe(409)
        expect(await conflict.json()).toMatchObject({ code: 'CHAT_CONTENT_CHANGED' })
    })

    it('checkpoints and prepares a compressed snapshot with progress', async () => {
        await writeInlay('backup-size-test')
        const before = await readEntityDatabase()
        const globalNote = 'Latest committed value for export'
        const saved = await patchEntitySnapshot(before, { ...before, globalNote })
        expect(saved.status).toBe(200)
        const prepared = await fetch(base + '/api/backup/export/prepare', { method: 'POST', headers })
        expect(prepared.status, await prepared.clone().text()).toBe(200)
        expect(prepared.headers.get('content-type')).toContain('application/x-ndjson')
        expect(prepared.headers.get('cache-control')).toContain('no-transform')
        const events = (await prepared.text()).trim().split('\n').map(line => JSON.parse(line))
        expect(events[0]).toMatchObject({ type: 'progress', stage: 'saving' })
        const compression = events.filter(event => event.stage === 'compressing')
        expect(compression[0].bytes).toBe(0)
        expect(compression.at(-1).bytes).toBe(compression.at(-1).totalBytes)
        expect(events.at(-2)).toMatchObject({ type: 'progress', stage: 'ready' })
        expect(events.at(-1).type).toBe('done')
        const url = events.at(-1).url

        const copyPath = join(directory, 'checkpointed.db')
        copyFileSync(join(directory, 'save/risuai.db'), copyPath)
        {
            using checkpointed = openDatabase(copyPath)
            const store = createAppDataStore(checkpointed)
            expect(store.getRootValue('globalNote')).toBe(globalNote)
        }

        const current = await readEntityDatabase()
        const updated = await patchEntitySnapshot(current, { ...current, globalNote: 'Changed after preparation' })
        expect(updated.status).toBe(200)
        const exported = await fetch(base + url, { headers })
        expect(exported.status).toBe(200)
        const backup = Buffer.from(await exported.arrayBuffer())
        expect(compression.at(-1).backupBytes).toBe(backup.length)
        expect(events.at(-2).totalBytes).toBe(backup.length)
        const entry = decodeBackup(backup)
            .find(entry => entry.name === 'database.risudat')!
        expect((await decodeRisuSave(entry.data)).globalNote).toBe(globalNote)
        expect((await fetch(base + url, { headers })).status).toBe(404)
    })

    it('merges independent settings changes and rejects overlapping edits over HTTP', async () => {
        const db = await readEntityDatabase()
        const patchDb = (after: any) => patchEntitySnapshot(db, after)
        expect((await patchDb({ ...db, globalChatVariables: { toggleA: 'on' } })).status).toBe(200)
        expect((await patchDb({ ...db, globalChatVariables: { toggleB: 'on' } })).status).toBe(200)
        expect((await patchDb({ ...db, globalChatVariables: { toggleA: 'off' } })).status).toBe(409)
        const saved = await readEntityDatabase()
        expect(saved.globalChatVariables).toEqual({ toggleA: 'on', toggleB: 'on' })
    })

    it('uses MessagePack for native entity reads and requests while keeping backups compatible', async () => {
        const readBinaryEntities = async (extraHeaders: Record<string, string> = {}) => {
            const bootstrap = await readEntityBootstrap({ binary: true, extraHeaders })
            return { ...bootstrap, database: entitiesToDatabase(bootstrap.entries) }
        }

        const initial = await readBinaryEntities()
        expect(initial.database.pluginCustomStorage).toEqual({
            'transport-test/json-string': '{ "id": 9007199254740993, "prompt": "keep this JSON text" }\n',
            'transport-test/scalar': 17,
            'transport-test/object': { enabled: true, values: ['한글', 3] },
        })

        const masked = await readBinaryEntities({ 'x-risu-plugin-storage-exclusion': 'all' })
        expect(masked.database.pluginCustomStorage).toEqual({})

        const patchDatabase = (baseDatabase: any, afterDatabase: any, maskedWrite = false) =>
            patchEntitySnapshot(baseDatabase, afterDatabase, {
                binary: true,
                extraHeaders: maskedWrite ? { 'x-risu-plugin-storage-exclusion': 'all' } : {},
            })

        const firstChange = await patchDatabase(
            masked.database,
            {
                ...masked.database,
                globalChatVariables: {
                    ...(masked.database.globalChatVariables ?? {}),
                    binaryTransportFirst: 'first',
                },
            },
            true,
        )
        expect(firstChange.status, await firstChange.clone().text()).toBe(200)
        expect(await firstChange.json()).toMatchObject({ success: true })

        const independentChange = await patchDatabase(
            masked.database,
            {
                ...masked.database,
                globalChatVariables: {
                    ...(masked.database.globalChatVariables ?? {}),
                    binaryTransportSecond: 'independent',
                },
            },
            true,
        )
        expect(independentChange.status, await independentChange.clone().text()).toBe(200)
        expect(await independentChange.json()).toMatchObject({ success: true })

        const overlappingChange = await patchDatabase(
            masked.database,
            {
                ...masked.database,
                globalChatVariables: {
                    ...(masked.database.globalChatVariables ?? {}),
                    binaryTransportFirst: 'conflicting',
                },
            },
            true,
        )
        expect(overlappingChange.status).toBe(409)
        expect(await overlappingChange.json()).toMatchObject({
            conflicts: [['value', 'globalChatVariables', 'binaryTransportFirst']],
        })

        const pluginCustomStorage = {
            ...initial.database.pluginCustomStorage,
            'transport-test/json-string': '{ "id": 9007199254740993, "updated": true }\n',
            'transport-test/scalar': 0,
            'transport-test/boolean': false,
        }
        const pluginWrite = await patchDatabase(initial.database, { ...initial.database, pluginCustomStorage })
        expect(pluginWrite.status, await pluginWrite.clone().text()).toBe(200)

        const current = await readBinaryEntities()
        expect(current.database).toMatchObject({
            globalChatVariables: {
                binaryTransportFirst: 'first',
                binaryTransportSecond: 'independent',
            },
            pluginCustomStorage,
        })

        const exported = await fetch(base + '/api/backup/export', { headers })
        expect(exported.status, await exported.clone().text()).toBe(200)
        const backup = Buffer.from(await exported.arrayBuffer())
        const databaseEntry = decodeBackup(backup).find(entry => entry.name === 'database.risudat')!
        const portable = await decodeRisuSave(databaseEntry.data)
        expect(portable.pluginCustomStorage).toEqual(pluginCustomStorage)
    })

    it('authenticates binary entity requests and rejects malformed MessagePack without writing', async () => {
        const before = await readEntityBootstrap()
        const options = { method: 'PATCH', body: Uint8Array.of(0xc1) }
        const unauthorized = await fetch(base + '/api/cosmos/batch', {
            ...options, headers: { 'content-type': 'application/octet-stream' },
        })
        expect(unauthorized.status).toBe(401)
        const malformed = await fetch(base + '/api/cosmos/batch', {
            ...options, headers: { ...headers, 'content-type': 'application/octet-stream' },
        })
        expect(malformed.status).toBe(400)
        const after = await readEntityBootstrap()
        expect(after.revision).toBe(before.revision)
        expect(after.entries).toEqual(before.entries)
    })

    it('persists plugin namespaces independently and authenticates binary storage operations', async () => {
        const call = async (namespace: string, request: unknown) => {
            const response = await fetch(`${base}/api/plugin-storage/${namespace}`, {
                method: 'POST', headers: { ...headers, 'content-type': 'application/octet-stream' },
                body: encode(request),
            })
            expect(response.status, await response.clone().text()).toBe(200)
            return decode(new Uint8Array(await response.arrayBuffer()))
        }
        const before = await readEntityBootstrap()
        const beforeDatabase = entitiesToDatabase(before.entries)
        for (const [namespace, value] of [['localStorage', 'string'], ['localForage', 'binary']]) {
            await call(namespace, { op: 'set', key: 'shared', value: Buffer.from(value), owner: namespace })
            expect((await call(namespace, { op: 'get', key: 'shared' })).value).toEqual(Uint8Array.from(Buffer.from(value)))
        }
        await call('localStorage', { op: 'import', entries: [{ key: 'shared', value: Buffer.from('old browser value') }] })
        expect((await call('localStorage', { op: 'get', key: 'shared' })).value).toEqual(Uint8Array.from(Buffer.from('string')))
        expect(await call('localStorage', { op: 'list' })).toEqual({ entries: [{ key: 'shared', owner: 'localStorage' }] })
        await call('localStorage', { op: 'clear' })
        expect(await call('localStorage', { op: 'get', key: 'shared' })).toEqual({ value: null })
        expect((await call('localForage', { op: 'get', key: 'shared' })).value).toEqual(Uint8Array.from(Buffer.from('binary')))
        await call('localForage', { op: 'remove', key: 'shared' })

        const unauthorized = await fetch(base + '/api/plugin-storage/localStorage', {
            method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: encode({ op: 'clear' }),
        })
        expect(unauthorized.status).toBe(401)
        for (const [namespace, request] of [
            ['includedInSave', { op: 'clear' }],
            ['localStorage', { op: 'set', key: 'invalid', value: 'requires bytes' }],
        ] as const) {
            const invalid = await fetch(`${base}/api/plugin-storage/${namespace}`, {
                method: 'POST', headers: { ...headers, 'content-type': 'application/octet-stream' }, body: encode(request),
            })
            expect(invalid.status).toBe(400)
        }
        const after = await readEntityBootstrap()
        expect(after.revision).toBe(before.revision)
        expect(entitiesToDatabase(after.entries)).toEqual(beforeDatabase)
    })

    // Runs last: it moves the route character into a hidden folder.
    it('privacy guard hides folders, their inlays and the private Drive folder, and asks for the password per session', async () => {
        const password = 'route-test-password'
        const json = { ...headers, 'content-type': 'application/json' }
        const database = await readEntityDatabase()
        const hiddenOrder = { ...database, characterOrder: [{ id: 'guard-folder', name: 'Guard', color: '', localOnly: true, data: [characterId] }] }
        expect((await patchEntitySnapshot(database, hiddenOrder)).status).toBe(200)
        await writeInlay('guard-inlay')
        expect((await fetch(base + getAssetDataUrl('inlay_info/guard-inlay'), {
            method: 'PUT', headers: {
                ...headers,
                'content-type': 'application/octet-stream',
            },
            body: JSON.stringify({ meta: { createdAt: 1, updatedAt: 1, charId: characterId } }),
        })).status).toBe(200)
        const session = await fetch(base + '/api/auth/session', { method: 'POST', headers })
        const cookie = session.headers.get('set-cookie')!.split(';')[0]
        const listInlays = async () => (await (await fetch(base + '/api/assets?prefix=inlay%2F', { headers })).json()).content
        const visibleCharacters = async () => {
            const bootstrap = await readEntityBootstrap()
            return bootstrap.entries.find((entry: any) => entry.target.kind === 'character-index')?.value
                .map((character: any) => character.chaId) ?? []
        }
        const cookieLogin = async () => (await (await fetch(base + '/api/auth/test', { headers: { cookie } })).json()).status
        const listPrivateDrive = async () => (await fetch(base + '/api/drive?path=private', { headers })).status
        const disableGuard = (password: string) => fetch(base + '/api/privacy-guard', {
            method: 'PATCH', headers: { ...json, cookie }, body: JSON.stringify({ enabled: false, password }),
        })
        expect(await listInlays()).toContain('inlay/guard-inlay')

        expect((await fetch(base + '/api/privacy-guard', {
            method: 'PATCH', headers: json, body: JSON.stringify({ enabled: true }),
        })).status).toBe(200)
        expect(await (await fetch(base)).text()).toContain('globalThis.__PRIVACY_GUARD__ = true')
        expect(await visibleCharacters()).toEqual([])
        expect(await listInlays()).not.toContain('inlay/guard-inlay')
        expect(await cookieLogin()).toBe('incorrect')
        expect(await listPrivateDrive()).toBe(404)

        expect((await disableGuard('wrong')).status).toBe(401)
        expect((await disableGuard(password)).status).toBe(200)
        expect(await visibleCharacters()).toEqual([characterId])
        expect(await listInlays()).toContain('inlay/guard-inlay')
        expect(await cookieLogin()).toBe('success')
        expect(await listPrivateDrive()).toBe(200)
    })
})
