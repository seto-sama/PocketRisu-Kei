import { verify } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { exchangeGoogleServiceAccountToken, createServerProviderAuthResolver } from './googleServiceAccount.js'
import { getTestKeyPair, makeServiceAccountFixture } from '../src/ts/preset/adapter/googleServiceAccount/__testFixtures'

describe('server service account token exchange', () => {
  it('resolves deferred credentials at provider dispatch and reuses the server token', async () => {
    const account = makeServiceAccountFixture()
    const fetchImpl = vi.fn(async () => Response.json({ access_token: 'server-token', expires_in: 3600 }))
    const resolveAuth = createServerProviderAuthResolver({ fetchImpl })
    const auth = { kind: 'google-service-account', serviceAccountJson: account.sourceJson }
    const headers = { Authorization: 'Bearer [server-auth]' }
    await resolveAuth(auth, headers)
    await resolveAuth(auth, {})
    expect(headers).toEqual({ authorization: 'Bearer server-token' })
    expect(fetchImpl).toHaveBeenCalledOnce()
  })
  it('signs and exchanges directly with Google without browser session authentication', async () => {
    const serviceAccount = makeServiceAccountFixture()
    const fetchImpl = vi.fn(async () => Response.json({ access_token: 'token', expires_in: 3600 }))
    const response = await exchangeGoogleServiceAccountToken({
      serviceAccountJson: serviceAccount.sourceJson,
      scope: 'test-scope',
      now: () => 1_000_000,
      fetchImpl,
    })
    expect(response.status).toBe(200)
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://oauth2.googleapis.com/token')
    expect(init.headers).not.toHaveProperty('risu-auth')
    const params = new URLSearchParams(init.body as string)
    expect(params.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer')
    const [header, payload, signature] = params.get('assertion')!.split('.')
    expect(JSON.parse(Buffer.from(header, 'base64url').toString())).toEqual({ alg: 'RS256', typ: 'JWT', kid: 'kid-1' })
    expect(JSON.parse(Buffer.from(payload, 'base64url').toString())).toEqual({
      iss: serviceAccount.clientEmail,
      scope: 'test-scope',
      aud: url,
      iat: 1000,
      exp: 4600,
    })
    expect(
      verify(
        'RSA-SHA256',
        Buffer.from(`${header}.${payload}`),
        getTestKeyPair().publicKey,
        Buffer.from(signature, 'base64url'),
      ),
    ).toBe(true)
  })
})
