import { afterAll, expect, test } from 'vitest'
import { access, stat } from 'node:fs/promises'
import path from 'node:path'
import { spawnServer, type ServerHandle } from './testSupport/compat/spawnServer.js'
import { createClient } from './testSupport/compat/client.js'
import { encodeInlayAsset } from '../src/ts/storage/inlayTransport'

let server: ServerHandle

afterAll(async () => { await server?.cleanup() })

test('preserves the cached image preview through compression and removes it with the original', async () => {
  server = await spawnServer()
  const client = await createClient(server.port, server.password)
  const session = await client.fetch('/api/auth/session', { method: 'POST' })
  const cookie = session.headers.get('set-cookie')!.split(';', 1)[0]
  const id = 'cached-image'
  const hex = (key: string) => Buffer.from(key, 'utf8').toString('hex')
  const image = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l7sAAAAASUVORK5CYII=',
    'base64',
  )
  for (const imageId of [id, 'second-image']) {
    const upload = await client.fetch('/api/assets/write', {
      method: 'POST',
      headers: { 'file-path': hex(`inlay/${imageId}`), 'content-type': 'application/octet-stream' },
      body: encodeInlayAsset({ type: 'image', ext: 'png', name: 'image.png', mime: 'image/png' }, image),
    })
    expect(upload.status).toBe(200)
  }

  const status = () => client.fetch('/api/assets/inlays/compress/status', { headers: { cookie } }).then(res => res.json())
  expect(await status()).toMatchObject({ running: false })

  const thumbnailUrl = `/api/assets/${hex(`inlay_thumb/${id}`)}`
  const first = await client.fetch(thumbnailUrl, { headers: { cookie } })
  expect(first.status).toBe(200)
  expect(first.headers.get('content-type')).toBe('image/webp')
  const preview = Buffer.from(await first.arrayBuffer())
  expect(preview.length).toBeGreaterThan(0)
  const etag = first.headers.get('etag')!
  const cachePath = path.join(server.cwd, 'save', 'inlays', '.image-thumbnails', `${id}.webp`)
  const before = (await stat(cachePath)).mtimeMs

  const compression = await client.fetch('/api/assets/inlays/compress', {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ format: 'webp', size: 'original', lossy: false }),
  })
  expect(compression.status).toBe(202)
  await expect.poll(status, { timeout: 10_000 })
    .toMatchObject({ running: false, current: 2, total: 2, compressed: 2, skipped: 0, error: null })
  expect((await stat(cachePath)).mtimeMs).toBe(before)

  const cached = await client.fetch(thumbnailUrl, { headers: { cookie, 'if-none-match': etag } })
  expect(cached.status).toBe(304)
  const repeat = await client.fetch(thumbnailUrl, { headers: { cookie } })
  expect(Buffer.from(await repeat.arrayBuffer())).toEqual(preview)
  expect((await stat(cachePath)).mtimeMs).toBe(before)

  expect((await client.fetch('/api/assets/remove', { headers: { 'file-path': hex(`inlay/${id}`) } })).status).toBe(200)
  await expect(access(cachePath)).rejects.toThrow()
  expect((await client.fetch(thumbnailUrl, { headers: { cookie } })).status).toBe(404)
})
