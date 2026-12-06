import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import express from 'express'
import compression from 'compression'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { loadTokenizerConfig, tokenizerAssetMiddleware } from './tokenizerAssets.js'

const file = 'token/claude/claude.json'
const config = { synthetic: '합성 tokenizer vocabulary '.repeat(100) }
const json = JSON.stringify(config)
let directory: string
let server: Server
let base: string

beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'tokenizer-assets-'))
    await mkdir(dirname(join(directory, file)), { recursive: true })
    await writeFile(join(directory, file + '.zst'), zstdCompressSync(json))

    const app = express()
    app.use(compression())
    app.use(tokenizerAssetMiddleware(directory))
    app.use((_req, res) => res.sendStatus(404))
    server = createServer(app)
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
})

afterAll(async () => {
    if (server) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    if (directory) await rm(directory, { recursive: true, force: true })
})

it('loads compressed JSON for server and HTTP clients', async () => {
    expect(await loadTokenizerConfig(file, directory)).toEqual(config)
    const response = await fetch(`${base}/${file}?v=synthetic`, { headers: { 'Accept-Encoding': 'gzip' } })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8')
    expect(response.headers.get('content-encoding')).toBe('gzip')
    expect(await response.json()).toEqual(config)

    const head = await fetch(`${base}/${file}`, { method: 'HEAD', headers: { 'Accept-Encoding': 'identity' } })
    expect(head.status).toBe(200)
    expect(head.headers.get('content-length')).toBe(String(Buffer.byteLength(json)))
    expect(await head.text()).toBe('')
})

it('leaves unrelated paths and write requests to other handlers', async () => {
    for (const [url, method] of [['/token/unknown.json', 'GET'], [`/${file}`, 'POST']]) {
        const response = await fetch(base + url, { method })
        expect(response.status).toBe(404)
    }
})
