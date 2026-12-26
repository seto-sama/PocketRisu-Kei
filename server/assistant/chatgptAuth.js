// https://developers.openai.com/siwc/token-sharing-open-source
// Keep tokens on the server. The browser only needs the connection status.
import nodeCrypto from 'node:crypto'
import http from 'node:http'
import path from 'node:path'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'

const ISSUER = 'https://auth.openai.com'
const CODEX_CLIENT = 'app_EMoamEEZ73f0CkXaXp7hrann'
const oauthBase = legacy => (legacy ? `${ISSUER}/oauth` : `${ISSUER}/api/accounts/oauth`)
const resourceFields = legacy => (legacy ? {} : { resource: RESOURCE })
const DISCOVERY_URL = `${ISSUER}/.well-known/openid-configuration`
export const RESOURCE = 'https://api.openai.com/v1'
const SCOPE = 'openid profile email offline_access'
const PLAN_SCOPE = 'chatgpt.tokens.use.direct'
const DYNAMIC_CLIENT_ID = 'dynamic_agent_client'
const CALLBACK_PATH = '/auth/callback'
const PREFERRED_PORT = 1455
const LOGIN_TTL_MS = 10 * 60_000
const REFRESH_MARGIN_MS = 60_000
const TERMINAL_REFRESH_ERRORS = new Set([
  'invalid_grant',
  'invalid_refresh_token',
  'token_expired',
  'refresh_token_expired',
  'refresh_token_invalidated',
  'refresh_token_reused',
])

export class AssistantError extends Error {
  constructor(code, message, status = 400) {
    super(message)
    this.name = 'AssistantError'
    this.code = code
    this.status = status
  }
}

const base64url = bytes => Buffer.from(bytes).toString('base64url')
const randomToken = () => base64url(nodeCrypto.randomBytes(32))

function decodeJwtPart(part) {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf-8'))
}

function grantedScopes(scope) {
  return new Set(typeof scope === 'string' ? scope.split(/\s+/).filter(Boolean) : [])
}

export function createChatgptAuth({
  savePath,
  appName = 'PocketRisu-Kei',
  fetchImpl = globalThis.fetch,
  now = Date.now,
  listenForCallback = true,
}) {
  const file = path.join(savePath, '__assistant_chatgpt')
  let stored = load()
  let pending = null
  let refreshing = null
  // Bumped by sign-in and sign-out so a refresh that started earlier cannot write stale tokens back.
  let generation = 0
  let discovery = null
  let jwks = null

  function load() {
    if (existsSync(file)) {
      try {
        const value = JSON.parse(readFileSync(file, 'utf-8'))
        if (value && typeof value.hostId === 'string') return value
      } catch {}
    }
    // The host id must be stable and chosen before the first sign-in.
    const value = { hostId: `urn:uuid:${nodeCrypto.randomUUID()}` }
    persist(value)
    return value
  }

  function persist(value = stored) {
    const temp = `${file}.tmp`
    writeFileSync(temp, JSON.stringify(value), { mode: 0o600 })
    renameSync(temp, file)
  }

  function status() {
    const tokens = stored.tokens
    return {
      connected: !!tokens,
      planUsage: !!tokens && (stored.legacy || grantedScopes(tokens.scope).has(PLAN_SCOPE)),
      email: tokens ? (stored.email ?? null) : null,
      pendingLogin: pending && pending.expiresAt > now() ? { redirectUri: pending.redirectUri } : null,
    }
  }

  async function postForm(url, fields) {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams(fields).toString(),
      signal: AbortSignal.timeout(30_000),
    })
    const body = await response.json().catch(() => ({}))
    return { response, body }
  }

  async function getDiscovery() {
    if (!discovery) {
      const response = await fetchImpl(DISCOVERY_URL, { signal: AbortSignal.timeout(30_000) })
      if (!response.ok) throw new AssistantError('discovery_failed', 'Could not reach the ChatGPT sign-in service', 502)
      discovery = await response.json()
    }
    return discovery
  }

  async function signingKey(kid) {
    for (const fresh of [false, true]) {
      if (fresh || !jwks) {
        const response = await fetchImpl((await getDiscovery()).jwks_uri, { signal: AbortSignal.timeout(30_000) })
        if (!response.ok) throw new AssistantError('discovery_failed', 'Could not load ChatGPT signing keys', 502)
        jwks = await response.json()
      }
      const jwk = jwks.keys?.find(key => key.kid === kid)
      if (jwk) return nodeCrypto.createPublicKey({ key: jwk, format: 'jwk' })
    }
    throw new AssistantError('invalid_id_token', 'Unknown ID token signing key', 502)
  }

  async function verifyIdToken(idToken, { clientId, nonce }) {
    const parts = typeof idToken === 'string' ? idToken.split('.') : []
    if (parts.length !== 3) throw new AssistantError('invalid_id_token', 'Missing ID token', 502)
    const header = decodeJwtPart(parts[0])
    const claims = decodeJwtPart(parts[1])
    if (header.alg !== 'RS256') throw new AssistantError('invalid_id_token', 'Unsupported ID token algorithm', 502)
    const key = await signingKey(header.kid)
    const valid = nodeCrypto.verify(
      'RSA-SHA256',
      Buffer.from(`${parts[0]}.${parts[1]}`),
      key,
      Buffer.from(parts[2], 'base64url'),
    )
    const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
    if (
      !valid ||
      claims.iss !== ISSUER ||
      !audience.includes(clientId) ||
      !(claims.exp * 1000 > now()) ||
      claims.nonce !== nonce
    ) {
      throw new AssistantError('invalid_id_token', 'The ID token failed verification', 502)
    }
    return claims
  }

  function closePending() {
    pending?.server?.close()
    pending = null
  }

  async function startCallbackListener(legacy) {
    if (!listenForCallback) return { server: null, port: PREFERRED_PORT }
    const server = http.createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (url.pathname !== CALLBACK_PATH) {
        res.writeHead(404).end()
        return
      }
      completeLogin(url.search).then(
        () => respondPage(res, 200, 'Signed in. You can close this window and return to PocketRisu-Kei.'),
        error => respondPage(res, 400, error instanceof AssistantError ? error.message : 'Sign-in failed.'),
      )
    })
    for (const port of legacy ? [PREFERRED_PORT] : [PREFERRED_PORT, 0]) {
      const bound = await new Promise(resolve => {
        server.once('error', () => resolve(false))
        server.listen(port, '127.0.0.1', () => resolve(true))
      })
      if (bound) return { server, port: server.address().port }
    }
    // Docker or a busy port: the user pastes the redirected URL instead.
    return { server: null, port: PREFERRED_PORT }
  }

  async function startLogin(legacy = false) {
    closePending()
    const verifier = randomToken()
    const nonce = randomToken()
    const state = randomToken()
    const { server, port } = await startCallbackListener(legacy)
    const redirectUri = `http://${legacy ? 'localhost' : '127.0.0.1'}:${port}${CALLBACK_PATH}`
    pending = { legacy, state, nonce, verifier, redirectUri, server, expiresAt: now() + LOGIN_TTL_MS }
    server?.unref()
    setTimeout(() => {
      if (pending?.state === state) closePending()
    }, LOGIN_TTL_MS).unref()

    const params = new URLSearchParams({
      client_id: legacy ? CODEX_CLIENT : (stored.clientId ?? DYNAMIC_CLIENT_ID),
      ...(legacy
        ? { codex_cli_simplified_flow: 'true', id_token_add_organizations: 'true', originator: appName }
        : { ext_agent_host_id: stored.hostId }),
      response_type: 'code',
      redirect_uri: redirectUri,
      scope: legacy ? SCOPE : `${SCOPE} resource.invoke ${PLAN_SCOPE}`,
      ...resourceFields(legacy),
      state,
      nonce,
      code_challenge_method: 'S256',
      code_challenge: base64url(nodeCrypto.createHash('sha256').update(verifier).digest()),
    })
    if (!legacy && !stored.clientId) params.set('agent_name_hint', appName)
    const authorize = legacy ? `${oauthBase(true)}/authorize` : `${ISSUER}/api/accounts/authorize`
    return { authorizeUrl: `${authorize}?${params}`, redirectUri }
  }

  // Accepts the full redirected URL (or just its query) pasted from a phone browser.
  async function completeLogin(callback) {
    let params
    try {
      const text = String(callback ?? '').trim()
      params = text.includes('://') ? new URL(text).searchParams : new URLSearchParams(text.replace(/^[?#]/, ''))
    } catch {
      throw new AssistantError('invalid_callback', 'That is not the sign-in redirect URL')
    }
    const attempt = pending
    if (!attempt || attempt.expiresAt <= now()) {
      throw new AssistantError('no_pending_login', 'The sign-in attempt expired. Start again.')
    }
    if (params.get('state') !== attempt.state) {
      throw new AssistantError('state_mismatch', 'The redirect URL belongs to a different sign-in attempt')
    }
    closePending()
    const started = generation
    if (params.get('error')) {
      throw new AssistantError(params.get('error'), 'Sign-in was cancelled or denied')
    }
    const code = params.get('code')
    const returnedClientId = params.get('client_id')
    if (!code) throw new AssistantError('invalid_callback', 'The redirect URL has no authorization code')
    const { legacy } = attempt
    const expectedClient = legacy ? CODEX_CLIENT : stored.clientId
    if (expectedClient && returnedClientId && returnedClientId !== expectedClient) {
      throw new AssistantError('client_mismatch', 'Sign-in returned a different app registration', 502)
    }
    const clientId = returnedClientId ?? expectedClient
    if (!clientId || clientId === DYNAMIC_CLIENT_ID) {
      throw new AssistantError('client_missing', 'Sign-in did not return an app registration', 502)
    }

    const { response, body } = await postForm(`${oauthBase(legacy)}/token`, {
      grant_type: 'authorization_code',
      client_id: clientId,
      code,
      code_verifier: attempt.verifier,
      redirect_uri: attempt.redirectUri,
      ...resourceFields(legacy),
    })
    if (!response.ok || typeof body.access_token !== 'string') {
      throw new AssistantError(body.error ?? 'token_exchange_failed', 'ChatGPT did not accept the sign-in', 502)
    }
    const claims = await verifyIdToken(body.id_token, { clientId, nonce: attempt.nonce })
    if (started !== generation) throw new AssistantError('signin_cancelled', 'Sign-in was cancelled', 409)
    generation++
    stored = {
      hostId: stored.hostId,
      legacy,
      clientId: legacy ? stored.clientId : clientId,
      accountId: legacy ? claims['https://api.openai.com/auth']?.chatgpt_account_id : undefined,
      sub: claims.sub,
      email: typeof claims.email === 'string' ? claims.email : null,
      tokens: tokensFrom(body, { scope: params.get('scope') }),
    }
    persist()
    return status()
  }

  function tokensFrom(body, previous = {}) {
    return {
      access: body.access_token,
      refresh: body.refresh_token ?? previous.refresh,
      idToken: body.id_token ?? previous.idToken,
      scope: body.scope ?? previous.scope,
      expiresAt: now() + (Number(body.expires_in) || 3600) * 1000,
    }
  }

  async function refresh() {
    const { legacy } = stored
    const tokens = stored.tokens
    const started = generation
    const { response, body } = await postForm(`${oauthBase(legacy)}/token`, {
      grant_type: 'refresh_token',
      client_id: legacy ? CODEX_CLIENT : stored.clientId,
      refresh_token: tokens.refresh,
      ...resourceFields(legacy),
    })
    if (started !== generation) {
      if (stored.tokens) return stored.tokens.access
      throw new AssistantError('signin_required', 'Sign in with ChatGPT first', 401)
    }
    if (!response.ok || typeof body.access_token !== 'string') {
      const code = typeof body.error === 'string' ? body.error : body.error?.code
      if (TERMINAL_REFRESH_ERRORS.has(code)) {
        // Keep the host id and issued client id: re-sign-in must reuse them.
        delete stored.tokens
        persist()
        throw new AssistantError('signin_required', 'The ChatGPT sign-in expired. Sign in again.', 401)
      }
      throw new AssistantError(code ?? 'refresh_failed', 'Could not refresh the ChatGPT sign-in', 502)
    }
    stored.tokens = tokensFrom(body, tokens)
    persist()
    return stored.tokens.access
  }

  // Refresh tokens rotate, so concurrent callers share one refresh.
  async function getAccessToken({ forceRefresh = false } = {}) {
    if (refreshing) return refreshing
    const tokens = stored.tokens
    if (!tokens) throw new AssistantError('signin_required', 'Sign in with ChatGPT first', 401)
    if (!forceRefresh && tokens.expiresAt - now() > REFRESH_MARGIN_MS) return tokens.access
    if (!tokens.refresh) {
      delete stored.tokens
      persist()
      throw new AssistantError('signin_required', 'The ChatGPT sign-in expired. Sign in again.', 401)
    }
    refreshing = refresh().finally(() => {
      refreshing = null
    })
    return refreshing
  }

  async function logout() {
    closePending()
    generation++
    const tokens = stored.tokens
    delete stored.tokens
    persist()
    const { legacy, clientId } = stored
    if (!tokens?.refresh || (!legacy && !clientId)) return
    try {
      const endpoint = (await getDiscovery()).revocation_endpoint
      if (endpoint) {
        await postForm(endpoint, {
          token: tokens.refresh,
          token_type_hint: 'refresh_token',
          client_id: legacy ? CODEX_CLIENT : clientId,
        })
      }
    } catch {}
  }

  async function requestAuth(forceRefresh = false) {
    const token = await getAccessToken({ forceRefresh })
    const headers = { authorization: `Bearer ${token}` }
    if (stored.legacy && stored.accountId) headers['ChatGPT-Account-Id'] = stored.accountId
    return { headers, legacy: stored.legacy }
  }

  return { requestAuth, status, startLogin, completeLogin, getAccessToken, logout, close: closePending }
}

function respondPage(res, status, message) {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' })
  const text = message.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`)
  res.end(`<!doctype html><meta charset="utf-8"><title>PocketRisu-Kei</title><p>${text}</p>`)
}
