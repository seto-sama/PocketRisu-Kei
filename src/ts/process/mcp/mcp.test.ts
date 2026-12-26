// @vitest-environment happy-dom
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { makeTestChat } from '../../storage/__testChat'
import type { character, Chat, Database } from '../../storage/database.svelte'
import { DBState, selectCharacter } from '../../stores.svelte'
import { MCPClient } from './mcplib'
import { fetchNative, openURL } from '../../globalApi.svelte'
import { callTool, getTools } from './mcp'
import { registeredCustomPluginMCPs, registerMCPModule } from './pluginmcp'

vi.mock('src/ts/alert.svelte', () => ({
  alertTOS: async () => true,
  alertInput: async () => 'synthetic',
}))
vi.mock(import('../../globalApi.svelte'), async importOriginal => ({
  ...(await importOriginal()),
  fetchNative: vi.fn(),
  openURL: vi.fn(),
}))

const plugin = 'plugin:open'
const register = (name: string) =>
  registerMCPModule(
    { identifier: plugin, name: 'open', version: '1', description: '' },
    async () => [{ name, description: '', inputSchema: {} }],
    async () => [{ type: 'text', text: name }],
  )

let owner: character
let chat: Chat

beforeEach(() => {
  vi.clearAllMocks()
  const target = makeTestChat({
    id: 'target',
    modules: ['internal:dice'],
  })
  DBState.db = {
    modules: ['internal:dice', plugin].map(url => ({ id: url, mcp: { url } })),
    characters: [
      { chaId: 'a', name: 'Alpha', chats: [makeTestChat(), target] },
      { chaId: 'b', chats: [makeTestChat({ id: 'open', modules: [plugin] })] },
    ],
  } as Database
  selectCharacter(1)
  owner = DBState.db.characters[0]
  chat = owner.chats[1]
})

it('exposes and dispatches a built-in tool enabled for the sending chat', async () => {
  expect(await getTools(owner, chat)).toMatchObject([{ name: 'rollDice', mcpURL: 'internal:dice' }])
  expect(await callTool('rollDice', { notation: '2d1+3' }, owner, chat)).toMatchObject([
    { text: expect.stringContaining('2d1+3: 5') },
  ])
})

it.each(['disabled', 'deleted'])('keeps a plugin until its last chat is %s', async change => {
  await register('openTool')
  expect((await getTools()).map(tool => tool.name)).toEqual(['openTool'])
  const destroyed = vi.spyOn(registeredCustomPluginMCPs.get(plugin), 'destroy')
  expect((await getTools(owner, chat)).map(tool => tool.name)).not.toContain('openTool')
  expect(destroyed).not.toHaveBeenCalled()
  const [, open] = DBState.db.characters
  if (change === 'disabled') open.chats[0].modules = []
  else open.chats = []
  await getTools(owner, chat)
  expect(destroyed).toHaveBeenCalledOnce()
})

it('uses the client a reloaded plugin registers', async () => {
  await register('oldTool')
  expect((await getTools()).map(tool => tool.name)).toEqual(['oldTool'])
  await register('newTool')
  expect((await getTools()).map(tool => tool.name)).toEqual(['newTool'])
  expect(await callTool('newTool', {})).toEqual([{ type: 'text', text: 'newTool' }])
})

it('reads SSE endpoints and RPC messages with CRLF and CR separators', async () => {
  const client = new MCPClient('https://mcp.test')
  const stream = new TransformStream()
  const writer = stream.writable.getWriter()
  const send = (event: string) => writer.write(new TextEncoder().encode(event))
  onTestFinished(() => writer.close())
  vi.mocked(fetchNative)
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(new Response(stream.readable))
    .mockImplementation(async (url, { body }) => {
      const { method, id } = JSON.parse(String(body))
      if (url !== 'https://mcp.test/send') return new Response(null, { status: 404 })
      if (method === 'initialize') {
        const result = { protocolVersion: '2024-11-05', serverInfo: { name: 'test', version: '1' } }
        await send(`data:{"id":"${id}",\rdata:"result":${JSON.stringify(result)}}\r\r`)
      }
      return new Response(null, { status: 202 })
    })
  const handshake = client.handshake()
  await send('event:endpoint\r\ndata:/send\r\n\r\n')
  await expect(handshake).resolves.toMatchObject({ serverInfo: { name: 'test' } })
})

it('keeps the session of an SSE handshake, renews it once expired and fails calls whose stream closes unanswered', async () => {
  const client = new MCPClient('https://mcp.test')
  const sent: string[] = []
  let session = 0
  vi.mocked(fetchNative).mockImplementation(async (_url, { body, headers }) => {
    const { id, method } = JSON.parse(String(body))
    const current = new Headers(headers).get('Mcp-Session-Id')
    sent.push(current ? `${method} ${current}` : method)
    if (method === 'tools/call' && current === 'session-1') return new Response(null, { status: 404 })
    if (method === 'initialize') session++
    const result = {
      protocolVersion: '2025-03-26',
      capabilities: { tools: {} },
      serverInfo: { name: 'test', version: '1' },
    }
    return new Response(method === 'initialize' ? `data:${JSON.stringify({ jsonrpc: '2.0', id, result })}\n\n` : '', {
      headers: { 'Content-Type': 'text/event-stream', 'Mcp-Session-Id': `session-${session}` },
    })
  })
  expect(await client.callTool('any', {})).toMatchObject([{ text: expect.stringContaining('Connection closed') }])
  expect(sent).toEqual([
    'initialize',
    'notifications/initialized session-1',
    'tools/call session-1',
    'initialize',
    'notifications/initialized session-2',
    'tools/call session-2',
  ])
})

it('uses a refreshed MCP token without reopening login', async () => {
  const client = new MCPClient('https://mcp.test')
  const refresh = {
    tokenUrl: 'https://mcp.test/token',
    clientId: 'client',
    clientSecret: 'secret',
    refreshToken: 'old',
  }
  client.getRefreshToken = async () => refresh
  client.registerRefreshToken = token => Object.assign(refresh, token)
  vi.mocked(fetchNative).mockResolvedValueOnce(Response.json({ access_token: 'token', refresh_token: 'next' }))
  await client.oauthLogin()
  expect(client.accessToken).toBe('token')
  expect(refresh.refreshToken).toBe('next')
  expect(openURL).not.toHaveBeenCalled()
})

it.each(['missing', 'wrong', 'matching'])('checks a %s OAuth state before exchanging the code', async mode => {
  const client = new MCPClient('https://mcp.test')
  const exchange = vi.fn(() => Response.json({ access_token: 'token' }))
  vi.mocked(fetchNative).mockImplementation(async url => {
    if (url.endsWith('/register')) return Response.json({ client_id: 'client' }, { status: 201 })
    if (url.endsWith('/token')) return exchange()
    if (!url.endsWith('/api')) return new Response(null, { status: 404 })
    const sent = new URL(String(vi.mocked(openURL).mock.calls[0][0])).searchParams.get('state')
    const state = mode === 'matching' ? sent : mode === 'wrong' ? 'other' : undefined
    return Response.json({ success: true, payload: { code: 'code', state } })
  })
  if (mode === 'matching') {
    await client.oauthLogin()
    expect(client.accessToken).toBe('token')
  } else {
    await expect(client.oauthLogin()).rejects.toThrow(/state/)
    expect(exchange).not.toHaveBeenCalled()
  }
})
