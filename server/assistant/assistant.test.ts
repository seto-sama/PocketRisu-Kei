import nodeCrypto from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import express from 'express'
import { afterEach, describe, expect, it, onTestFinished } from 'vitest'
import { assistantTools } from '../../shared/assistantTool.mjs'
import { createChatgptAuth } from './chatgptAuth.js'
import { createSessionStore } from './sessions.js'
import { listModels, streamResponse } from './responses.js'
import { installAssistantRoutes } from '../routes/assistant.js'
import { requestGuard } from '../utils/requestGuard.js'

const { privateKey, publicKey } = nodeCrypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
const ISSUED = 'oaiapp_test'

function signIdToken(claims: Record<string, unknown>) {
  const head = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'k1' })).toString('base64url')
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url')
  const sig = nodeCrypto.sign('RSA-SHA256', Buffer.from(`${head}.${body}`), privateKey).toString('base64url')
  return `${head}.${body}.${sig}`
}

function sse(events: unknown[]) {
  return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), {
    headers: { 'content-type': 'text/event-stream' },
  })
}

function fakeOpenAI() {
  const calls: { url: string; form?: URLSearchParams; json?: any; auth?: string; account?: string | null }[] = []
  let nonce = ''
  let refreshCount = 0
  const server = {
    calls,
    refreshError: null as string | null,
    responses: [] as (() => Response)[],
    fetch: async (input: string, init: RequestInit = {}) => {
      const url = String(input)
      const headers = new Headers(init.headers)
      const body = typeof init.body === 'string' ? init.body : undefined
      const call = {
        url,
        account: headers.get('ChatGPT-Account-Id'),
        auth: headers.get('authorization') ?? undefined,
        form: headers.get('content-type')?.includes('urlencoded') ? new URLSearchParams(body) : undefined,
        json: headers.get('content-type')?.includes('json') && body ? JSON.parse(body) : undefined,
      }
      calls.push(call)
      if (url.endsWith('/.well-known/openid-configuration')) {
        return Response.json({ jwks_uri: 'https://auth.test/jwks', revocation_endpoint: 'https://auth.test/revoke' })
      }
      if (url === 'https://auth.test/jwks') {
        return Response.json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1' }] })
      }
      if (url === 'https://auth.test/revoke') return new Response(null, { status: 200 })
      if (url.endsWith('/oauth/token')) {
        if (call.form!.get('grant_type') === 'refresh_token') {
          await new Promise(resolve => setTimeout(resolve, 5))
          if (server.refreshError) return Response.json({ error: server.refreshError }, { status: 400 })
          refreshCount++
          return Response.json({
            access_token: `access-${refreshCount + 1}`,
            refresh_token: `refresh-${refreshCount + 1}`,
            expires_in: 3600,
          })
        }
        return Response.json({
          access_token: 'access-1',
          refresh_token: 'refresh-1',
          expires_in: 3600,
          id_token: signIdToken({
            iss: 'https://auth.openai.com',
            aud: call.form!.get('client_id'),
            'https://api.openai.com/auth': { chatgpt_account_id: 'workspace-test' },
            sub: 'u1',
            email: 'a@example.test',
            exp: Date.now() / 1000 + 600,
            nonce,
          }),
        })
      }
      if (url.startsWith('https://chatgpt.com/backend-api/codex/models?')) {
        return Response.json({ models: [{ slug: 'test-model' }] })
      }
      if (url.endsWith('/responses')) return server.responses.shift()!()
      throw new Error(`unexpected fetch ${url}`)
    },
    setNonce: (value: string) => {
      nonce = value
    },
  }
  return server
}

let clock = Date.now()
const dirs: string[] = []
function setup() {
  const openai = fakeOpenAI()
  const savePath = mkdtempSync(path.join(os.tmpdir(), 'assistant-'))
  dirs.push(savePath)
  const auth = createChatgptAuth({
    savePath,
    fetchImpl: openai.fetch as typeof fetch,
    now: () => clock,
    listenForCallback: false,
  })
  return { openai, auth, savePath }
}

async function signIn(openai: ReturnType<typeof fakeOpenAI>, auth: ReturnType<typeof createChatgptAuth>) {
  const { authorizeUrl } = await auth.startLogin()
  const params = new URL(authorizeUrl).searchParams
  openai.setNonce(params.get('nonce')!)
  const redirect = `http://127.0.0.1:1455/auth/callback?code=c1&state=${params.get('state')}&client_id=${ISSUED}&scope=openid+chatgpt.tokens.use.direct`
  return { params, status: await auth.completeLogin(redirect) }
}

afterEach(() => {
  clock = Date.now()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

async function serve() {
  const { auth, openai, savePath } = setup()
  const app = express()
  app.use(express.json())
  installAssistantRoutes(app, {
    authenticated: requestGuard(() => true),
    assistantAuth: auth,
    fetchImpl: openai.fetch,
    sessions: createSessionStore({ savePath }),
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  onTestFinished(() => {
    server.close()
  })
  const { port } = server.address() as { port: number }
  const url = `http://127.0.0.1:${port}/api/assistant`
  const chat = (body: object) =>
    fetch(url + '/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'm', instructions: 'i', tools: [{ type: 'web_search' }], ...body }),
    })
  return { openai, auth, savePath, url, chat }
}

async function events(response: Response) {
  return (await response.text())
    .trim()
    .split('\n')
    .map(line => JSON.parse(line))
}

describe('ChatGPT sign-in', () => {
  it('registers dynamically with PKCE, keeps tokens server-side and reuses the issued client', async () => {
    const { openai, auth, savePath } = setup()
    const { params, status } = await signIn(openai, auth)

    expect(params.get('client_id')).toBe('dynamic_agent_client')
    expect(params.get('agent_name_hint')).toBeTruthy()
    expect(params.get('ext_agent_host_id')).toMatch(/^urn:uuid:/)
    const exchange = openai.calls.find(call => call.form?.get('grant_type') === 'authorization_code')!.form!
    const challenge = nodeCrypto.createHash('sha256').update(exchange.get('code_verifier')!).digest('base64url')
    expect(params.get('code_challenge')).toBe(challenge)
    expect(exchange.get('client_id')).toBe(ISSUED)
    expect(status).toEqual({ connected: true, planUsage: true, email: 'a@example.test', pendingLogin: null })
    expect(statSync(path.join(savePath, '__assistant_chatgpt')).mode & 0o777).toBe(0o600)

    const again = new URL((await auth.startLogin()).authorizeUrl).searchParams
    expect(again.get('client_id')).toBe(ISSUED)
    expect(again.get('agent_name_hint')).toBeNull()
    expect(again.get('ext_agent_host_id')).toBe(params.get('ext_agent_host_id'))
  })

  it('rejects a foreign state without dropping the attempt, and a token with the wrong nonce', async () => {
    const { openai, auth } = setup()
    const { authorizeUrl } = await auth.startLogin()
    const state = new URL(authorizeUrl).searchParams.get('state')
    await expect(auth.completeLogin(`?code=c&state=other&client_id=${ISSUED}`)).rejects.toMatchObject({
      code: 'state_mismatch',
    })

    openai.setNonce('wrong')
    await expect(auth.completeLogin(`?code=c&state=${state}&client_id=${ISSUED}`)).rejects.toMatchObject({
      code: 'invalid_id_token',
    })
    expect(auth.status().connected).toBe(false)
  })

  it('shares one refresh between concurrent callers and stores the rotated token', async () => {
    const { openai, auth, savePath } = setup()
    await signIn(openai, auth)
    clock += 3_600_000

    const tokens = await Promise.all([auth.getAccessToken(), auth.getAccessToken(), auth.getAccessToken()])

    expect(tokens).toEqual(['access-2', 'access-2', 'access-2'])
    expect(openai.calls.filter(call => call.form?.get('grant_type') === 'refresh_token')).toHaveLength(1)
    expect(JSON.parse(readFileSync(path.join(savePath, '__assistant_chatgpt'), 'utf-8')).tokens.refresh).toBe(
      'refresh-2',
    )
  })

  it('does not restore tokens when sign-out lands during a refresh', async () => {
    const { openai, auth } = setup()
    await signIn(openai, auth)
    clock += 3_600_000

    const pending = auth.getAccessToken()
    await auth.logout()

    await expect(pending).rejects.toMatchObject({ code: 'signin_required' })
    expect(auth.status().connected).toBe(false)
  })

  it('does not restore tokens when sign-out lands during sign-in completion', async () => {
    const { openai, auth } = setup()
    const { authorizeUrl } = await auth.startLogin()
    const params = new URL(authorizeUrl).searchParams
    openai.setNonce(params.get('nonce')!)

    const completing = auth.completeLogin(`?code=c&state=${params.get('state')}&client_id=${ISSUED}`)
    await auth.logout()

    await expect(completing).rejects.toMatchObject({ code: 'signin_cancelled' })
    expect(auth.status().connected).toBe(false)
  })

  it('drops unusable tokens on a terminal refresh error but keeps the issued client', async () => {
    const { openai, auth } = setup()
    await signIn(openai, auth)
    clock += 3_600_000
    openai.refreshError = 'invalid_grant'

    await expect(auth.getAccessToken()).rejects.toMatchObject({ code: 'signin_required', status: 401 })
    expect(auth.status().connected).toBe(false)
    expect(new URL((await auth.startLogin()).authorizeUrl).searchParams.get('client_id')).toBe(ISSUED)
  })
})

describe('assistant responses', () => {
  it('accepts direct model lists and ignores hidden and empty entries', async () => {
    const { openai, auth } = setup()
    await signIn(openai, auth)
    const fetchImpl = async () =>
      Response.json(['alpha', { id: 'beta', name: 'Beta' }, { slug: 'gamma', visibility: 'hide' }, { id: '' }])
    expect(await listModels(auth, { fetchImpl })).toEqual([
      { id: 'alpha', name: 'alpha' },
      { id: 'beta', name: 'Beta' },
    ])
  })

  it('accepts a pasted Codex callback, refreshes and streams in the selected workspace', async () => {
    const { openai, auth } = setup()
    await signIn(openai, auth)
    await auth.logout()
    const { authorizeUrl, redirectUri } = await auth.startLogin(true)
    const params = new URL(authorizeUrl).searchParams
    expect(redirectUri).toBe('http://localhost:1455/auth/callback')
    openai.setNonce(params.get('nonce')!)
    await auth.completeLogin(`${redirectUri}?code=test&state=${params.get('state')}`)
    const options = { fetchImpl: openai.fetch as typeof fetch }
    expect(await listModels(auth, options)).toEqual([{ id: 'test-model', name: 'test-model' }])
    openai.responses.push(
      () => new Response(null, { status: 401 }),
      () => sse([{ type: 'response.completed' }]),
    )
    await streamResponse(auth, { model: 'test-model', instructions: 'test', input: [] }, options).next()
    expect(openai.calls.at(-1)).toMatchObject({
      url: 'https://chatgpt.com/backend-api/codex/responses',
      auth: 'Bearer access-2',
      account: 'workspace-test',
    })
    const refresh = openai.calls.at(-2)!
    expect(refresh.url).toBe('https://auth.openai.com/oauth/token')
    expect(refresh.form?.get('client_id')).toBe(params.get('client_id'))
    await auth.logout()
    expect(new URL((await auth.startLogin()).authorizeUrl).searchParams.get('client_id')).toBe(ISSUED)
  })

  it('refreshes once on 401 and streams text until completion', async () => {
    const { openai, auth } = setup()
    await signIn(openai, auth)
    openai.responses.push(
      () => new Response('{}', { status: 401 }),
      () =>
        sse([
          { type: 'response.output_text.delta', delta: 'Hel' },
          { type: 'response.output_text.delta', delta: 'lo' },
          { type: 'response.completed' },
        ]),
    )

    const chunks: string[] = []
    for await (const chunk of streamResponse(
      auth,
      { model: 'm', instructions: 'i', input: [] },
      { fetchImpl: openai.fetch as typeof fetch },
    )) {
      chunks.push(chunk)
    }

    expect(chunks.join('')).toBe('Hello')
    expect(openai.calls.filter(call => call.url.endsWith('/v1/responses')).map(call => call.auth)).toEqual([
      'Bearer access-1',
      'Bearer access-2',
    ])
  })

  it('relays a structure call and sends the paired result with only the built-in tools', async () => {
    const { openai, auth, chat } = await serve()
    await signIn(openai, auth)
    const call = {
      type: 'function_call',
      name: 'read_structure',
      call_id: 'sample',
      arguments: '{"section":"lua","offset":0}',
    }
    openai.responses.push(
      () => sse([{ type: 'response.output_item.done', item: call }, { type: 'response.completed' }]),
      () => sse([{ type: 'response.output_text.delta', delta: 'answer' }, { type: 'response.completed' }]),
    )
    const input: unknown[] = [{ role: 'user', content: 'question' }]
    const request = async () => events(await chat({ input, inspect: true }))
    const [event] = await request()
    expect(event).toEqual({ type: 'call', name: call.name, call_id: call.call_id, arguments: call.arguments })
    input.push({ ...event, type: 'inspection', output: 'masked' })
    expect(await request()).toEqual([{ type: 'delta', text: 'answer' }, { type: 'done' }])
    const body = openai.calls.at(-1)!.json
    for (const tool of body.tools) expect(assistantTools).toContainEqual(tool)
    const read = body.tools.find(tool => tool.name === 'read_structure')
    expect(read.parameters.properties.section.enum).not.toContain('history')
    expect(body.input.slice(1)).toEqual([call, { type: 'function_call_output', call_id: 'sample', output: 'masked' }])
  })

  it('streams through the route, forwarding only the allowlisted request shape', async () => {
    const { openai, auth, chat } = await serve()
    await signIn(openai, auth)
    openai.responses.push(() =>
      sse([
        { type: 'response.output_text.delta', delta: 'ok' },
        {
          type: 'response.failed',
          response: { error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'limit' } },
        },
      ]),
    )
    const response = await chat({
      input: [{ role: 'user', content: 'q', extra: 'x', images: ['data:image/png;base64,AAAA'] }],
      character: 'unmasked',
    })
    expect(await events(response)).toEqual([
      { type: 'delta', text: 'ok' },
      { type: 'error', code: 'subscription_sharing_usage_limit_exceeded', message: 'limit' },
    ])
    expect(openai.calls.find(call => call.url.endsWith('/v1/responses'))!.json).toEqual({
      model: 'm',
      instructions: 'i',
      input: [
        {
          role: 'user',
          content: [
            { type: 'input_text', text: 'q' },
            { type: 'input_image', image_url: 'data:image/png;base64,AAAA' },
          ],
        },
      ],
      store: false,
      stream: true,
    })
    // Only inline images pass, so the upstream never fetches a URL on the user's behalf.
    const remote = await chat({ input: [{ role: 'user', content: 'q', images: ['https://example.test/a.png'] }] })
    expect(remote.status).toBe(400)
  })
})

describe('assistant sessions', () => {
  it('keeps one file per session in save/theseus, lists them by character and refuses stale saves', async () => {
    const { savePath, url: base } = await serve()
    const url = (id: string, revision = 0) => `${base}/sessions/${encodeURIComponent(id)}?revision=${revision}`
    const put = (id: string, body: object, revision = 0) =>
      fetch(url(id, revision), {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ characterId: 'card/1', provider: 'api', title: id, turns: [], ...body }),
      })
    const list = async (character: string) =>
      (await fetch(`${base}/sessions?character=${encodeURIComponent(character)}`)).json()
    expect(await list('card/1')).toEqual([])
    // Only one tab can save from the same revision.
    const saves = await Promise.all([put('a', {}), put('a', {})])
    expect(saves.map(response => response.status).sort()).toEqual([200, 409])
    // Retired metadata survives later saves without being sent by the client.
    const stored = path.join(savePath, 'theseus', 'a.jsonl')
    const [metadata, content] = readFileSync(stored, 'utf8').split('\n')
    writeFileSync(stored, `${JSON.stringify({ ...JSON.parse(metadata), questions: 7 })}\n${content}\n`)
    // The longest allowed first line still lists.
    const title = '가'.repeat(300)
    const turns = [{ role: 'user', sent: 'line\nbreak', shown: 'x'.repeat(20_000) }]
    expect(await (await put('a', { title, turns, open: true, mask: null }, 1)).json()).toEqual({ revision: 2 })
    await put('b', {})
    await put('c', { characterId: 'card-2' })
    writeFileSync(path.join(savePath, 'theseus', 'damaged.jsonl'), '{"characterId":"card/1"')
    const listed = await list('card/1')
    expect(listed.map((info: { id: string }) => info.id).sort()).toEqual(['a', 'b'])
    const info = listed.find((entry: { id: string }) => entry.id === 'a')
    expect(info).toMatchObject({ title: '가'.repeat(200), open: true, provider: 'api', revision: 2, questions: 7 })
    expect(info).not.toHaveProperty('turns')
    expect(await (await fetch(url('a'))).json()).toEqual({ ...info, turns, mask: null })
    for (const body of [{ characterId: '' }, { provider: 'other' }, { turns: null }]) {
      expect((await put('d', body)).status).toBe(400)
    }
    expect((await put('../escape', {})).status).toBe(400)
    expect((await fetch(url('a'), { method: 'DELETE' })).status).toBe(204)
    // A tab that still has the deleted session open is told, instead of bringing it back under the same ID.
    expect((await put('a', {}, 2)).status).toBe(409)
    expect((await fetch(url('a'))).status).toBe(404)
    expect(readdirSync(path.join(savePath, 'theseus')).sort()).toEqual(['b.jsonl', 'c.jsonl', 'damaged.jsonl'])
  })
})
