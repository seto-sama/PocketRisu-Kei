import { hash } from 'node:crypto'
import { afterAll, expect, test } from 'vitest'
import { databaseToInitialEntities, entitiesToDatabase } from '../../shared/entities.mjs'
import { spawnServer, type ServerHandle } from '../testSupport/compat/spawnServer.js'
import { createClient } from '../testSupport/compat/client.js'

let server: ServerHandle | undefined
afterAll(async () => {
  await server?.cleanup()
})

test('reference scans protect hidden content without enumerating it over HTTP', async () => {
  server = await spawnServer()
  const client = await createClient(server.port, server.password)
  const secret = 'Private chat text {{inlay::private-image}}'
  const initialized = await client.fetch('/api/cosmos/initialize', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      ...databaseToInitialEntities({
        characterOrder: [{ name: 'Local', localOnly: true, data: ['private-character'] }],
        characters: [
          {
            chaId: 'private-character',
            name: 'Private',
            chats: [
              {
                id: 'private-chat',
                message: [{ role: 'char', data: secret }],
              },
            ],
          },
        ],
      }),
      expectedRevision: 0,
    }),
  })
  expect(initialized.status).toBe(200)
  const headers = { 'content-type': 'application/json' }
  expect(
    (
      await client.fetch('/api/privacy-guard', {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ enabled: true }),
      })
    ).status,
  ).toBe(200)
  const projection = (await (await client.fetch('/api/cosmos/bootstrap', { headers })).json()) as any
  expect(entitiesToDatabase(projection.entries).characters).toEqual([])

  const translationKey = `cache/llm-translate/${hash('sha256', secret)}.json`
  for (const [kind, candidate] of [
    ['translation-cache', translationKey],
    ['inlay', 'private-image'],
  ]) {
    const response = await client.fetch('/api/database/content-references', {
      method: 'POST',
      headers,
      body: JSON.stringify({ kind, candidates: [candidate, 'unused'] }),
    })
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toEqual({ kind, scannedAt: expect.any(Number), used: [true, false] })
  }
  const invalid = await client.fetch('/api/database/content-references', {
    method: 'POST',
    headers,
    body: JSON.stringify({ kind: 'translation-cache' }),
  })
  expect(invalid.status).toBe(400)
  const rawText = await client.fetch('/api/database/content-references', {
    method: 'POST',
    headers,
    body: JSON.stringify({ kind: 'translation', candidates: [secret] }),
  })
  expect(rawText.status).toBe(400)
  const unauthenticated = await fetch(`http://127.0.0.1:${server.port}/api/database/content-references`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ kind: 'translation-cache', candidates: [] }),
  })
  expect(unauthenticated.status).toBe(401)
  expect(await unauthenticated.json()).toMatchObject({ code: 'AUTH_REQUIRED' })
  const legacy = await client.fetch('/api/database/content-references?kind=translation', { headers })
  expect(await legacy.text()).not.toContain(secret)
})
