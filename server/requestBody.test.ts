import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import express from 'express'
import { installAuthenticatedBodyParsing } from './requestBody.js'
import { requestGuard } from './utils/requestGuard.js'
import { installProxyRoutes } from './routes/proxy.js'
import { installAuthRoutes } from './routes/auth.js'
import { createAuthService } from './auth.js'
import { createPrivacyGuard } from './privacyGuard.js'

type Fixture = { directory: string; base: string; setupToken: string; close(): Promise<void> }
const fixtures: Fixture[] = []

async function startFixture(prepare?: (auth: ReturnType<typeof createAuthService>) => void): Promise<Fixture> {
  const directory = mkdtempSync(join(tmpdir(), 'risu-request-body-'))
  const auth = createAuthService({ savePath: directory })
  prepare?.(auth)
  const app = express()
  installAuthRoutes(app, {
    auth,
    privacyGuard: createPrivacyGuard({ savePath: directory }),
    broadcastPrivacyGuardChanged: () => {},
  })
  installAuthenticatedBodyParsing(app, { downloadable: requestGuard(auth.checkDownloadAuth) })
  app.post('/api/body-check', (req: any, res: any) => res.json({ body: req.body ?? null }))
  installProxyRoutes(app, { checkAuth: auth.checkAuth })
  const server = app.listen(0, '127.0.0.1')
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve)
    server.once('error', reject)
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Test server did not bind a TCP port')
  const base = `http://127.0.0.1:${address.port}`
  const fixture = {
    base,
    directory,
    setupToken: auth.setupLinkPath().replace('/#setup=', ''),
    close: async () => {
      server.closeAllConnections()
      await new Promise<void>((resolve, reject) => server.close(error => (error ? reject(error) : resolve())))
      rmSync(directory, { recursive: true, force: true })
    },
  }
  fixtures.push(fixture)
  return fixture
}

afterEach(async () => {
  vi.useRealTimers()
  await Promise.all(fixtures.splice(0).map(fixture => fixture.close()))
})

async function login(fixture: Fixture): Promise<Record<string, string>> {
  const options = {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: 'chosen-password' }),
  }
  expect(
    (
      await fetch(`${fixture.base}/api/auth/set-password`, {
        ...options,
        body: JSON.stringify({ password: 'chosen-password', setupToken: fixture.setupToken }),
      })
    ).status,
  ).toBe(200)
  const response = await fetch(`${fixture.base}/api/auth/login`, options)
  expect(response.status).toBe(200)
  const { token } = await response.json()
  return { 'risu-auth': token }
}

describe('authenticated request body parsing', () => {
  it('rejects unauthenticated malformed and compressed JSON before parsing', async () => {
    const fixture = await startFixture()
    const malformed = await fetch(`${fixture.base}/api/body-check`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{broken',
    })
    expect(malformed.status).toBe(401)
    const { gzipSync } = await import('node:zlib')
    const compressed = await fetch(`${fixture.base}/api/body-check`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' },
      body: gzipSync(Buffer.from('{broken')),
    })
    expect(compressed.status).toBe(401)
  })

  it('parses authorized JSON and text and accepts a session cookie', async () => {
    const fixture = await startFixture()
    const send = (path: string, contentType: string, body: BodyInit, headers: Record<string, string> = {}) =>
      fetch(fixture.base + path, {
        method: 'POST',
        headers: { ...headers, 'content-type': contentType },
        body,
      })
    const authorized = await login(fixture)
    const json = await send('/api/body-check', 'application/json', JSON.stringify({ value: 7 }), authorized)
    expect(await json.json()).toEqual({ body: { value: 7 } })
    const text = await send('/api/body-check', 'text/plain', 'plain body', authorized)
    expect(await text.json()).toEqual({ body: 'plain body' })
    const sessionResponse = await fetch(`${fixture.base}/api/auth/session`, { method: 'POST', headers: authorized })
    expect(sessionResponse.status).toBe(200)
    const session = await send('/api/body-check', 'application/json', JSON.stringify({ via: 'session' }), {
      cookie: sessionResponse.headers.get('set-cookie')!.split(';')[0],
    })
    expect(await session.json()).toEqual({ body: { via: 'session' } })
  })

  it('requires the one-time setup token for the first password', async () => {
    const fixture = await startFixture()
    const setPassword = (body: unknown) =>
      fetch(fixture.base + '/api/auth/set-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    const testAuth = async () => (await (await fetch(fixture.base + '/api/auth/test')).json()).status
    expect(fixture.setupToken).toMatch(/^[0-9a-f]{64}$/)
    const missing = await setPassword({ password: 'intruder-password' })
    expect(missing.status).toBe(403)
    expect((await missing.json()).code).toBe('AUTH_SETUP_TOKEN_INVALID')
    expect((await setPassword({ password: 'intruder-password', setupToken: 'f'.repeat(64) })).status).toBe(403)
    expect((await setPassword({ password: 'intruder-password', setupToken: fixture.setupToken.slice(1) })).status).toBe(
      403,
    )
    expect((await setPassword({ password: '  ', setupToken: fixture.setupToken })).status).toBe(400)
    expect(await testAuth()).toBe('unset')
    expect((await setPassword({ password: 'chosen-password', setupToken: fixture.setupToken })).status).toBe(200)
    expect(await testAuth()).toBe('incorrect')
    const reused = await setPassword({ password: 'intruder-password', setupToken: fixture.setupToken })
    expect(reused.status).toBe(409)
    expect(
      (
        await fetch(fixture.base + '/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ password: 'chosen-password' }),
        })
      ).status,
    ).toBe(200)
  })

  it('slides the cookie deadline on access without reviving expired bearer tokens', async () => {
    const fixture = await startFixture()
    vi.useFakeTimers({ toFake: ['Date'] })
    const start = Date.UTC(2026, 0, 1)
    const day = 24 * 60 * 60 * 1000
    vi.setSystemTime(start)
    const headers = await login(fixture)
    const devices = (auth: Record<string, string>) =>
      fetch(fixture.base + '/api/auth/active-devices', { headers: auth })
    const session = await fetch(fixture.base + '/api/auth/session', { method: 'POST', headers })
    const cookie = session.headers.get('set-cookie')!.split(';')[0]
    const restore = async () => (await fetch(fixture.base + '/api/auth/test', { headers: { cookie } })).json()
    vi.setSystemTime(start + 6 * day)
    expect((await devices(headers)).status).toBe(200)
    const access = await devices({ ...headers, cookie })
    expect(access.headers.get('set-cookie')).toContain('Max-Age=604800')
    expect((await access.json()).devices).toMatchObject([{ createdAt: start, lastSeenAt: start + 6 * day }])
    vi.setSystemTime(start + 12 * day)
    const expired = await devices(headers)
    expect(expired.status).toBe(401)
    expect(await expired.json()).toMatchObject({ code: 'AUTH_TOKEN_EXPIRED' })
    const restored = await restore()
    expect(restored.expiresInMs).toBe(7 * day)
    const renewed = { 'risu-auth': restored.token }
    expect((await devices(renewed)).status).toBe(200)
    vi.setSystemTime(start + 19 * day)
    expect((await devices(renewed)).status).toBe(401)
    expect(await restore()).toEqual({ status: 'incorrect' })
    expect((await fetch(fixture.base + '/api/auth/token/refresh', { method: 'POST', headers: renewed })).ok).toBe(false)
  })

  it('revokes only the selected login across cookie and header access', async () => {
    const fixture = await startFixture()
    const headers = await login(fixture)
    const second = await fetch(fixture.base + '/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'chosen-password' }),
    })
    const cookie = second.headers.get('set-cookie')!.split(';')[0]
    const token = (await second.json()).token
    const url = fixture.base + '/api/auth/active-devices'
    const list = async () => (await (await fetch(url, { headers })).json()).devices
    const devices = await list()
    expect(devices).toMatchObject([{ current: true }, { current: false }])
    expect(JSON.stringify(devices)).not.toContain(cookie.split('=')[1])
    expect((await fetch(url + '/' + devices[1].id, { method: 'DELETE', headers })).ok).toBe(true)
    expect((await fetch(url, { headers: { 'risu-auth': token } })).status).toBe(401)
    expect(
      (
        await fetch(fixture.base + '/api/body-check', {
          method: 'POST',
          headers: { cookie, 'content-type': 'application/json' },
          body: '{}',
        })
      ).status,
    ).toBe(401)
    expect(await list()).toMatchObject([{ id: devices[0].id, current: true }])
    const restored = createAuthService({ savePath: fixture.directory })
    expect(await restored.checkAuth({ headers }, null, true)).toBe(true)
    expect(await restored.checkAuth({ headers: { 'risu-auth': token } }, null, true)).toBe(false)
    expect(restored.cookieSession({ headers: { cookie } })).toBeNull()
  })
})
