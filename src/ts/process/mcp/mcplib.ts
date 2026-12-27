import { parseSseStream } from '../../preset/adapter/sse'
import { textResult } from './internalmcp'
import { isDebugEnabled } from 'src/ts/debug'
import { Buffer } from 'buffer'
import { createEntityId } from 'src/ts/id'
import { fetchNative } from '../../network/nativeFetch'
import { openURL } from '../../globalApi.svelte'
import { alertInput, alertTOS } from '../../alert.svelte'

export type MCPTool = {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  annotations?: Record<string, unknown>
}
export type JsonRPC = {
  jsonrpc: '2.0'
  id: number | string
  result?: unknown
  error?: { code: number; message: string; data?: unknown }
}
export type JsonPing = { jsonrpc: '2.0'; id: string; method: 'ping' }
export type RPCRequestResult = { rpc: JsonRPC; http: { status: number; headers: Record<string, string> } }
export type SseEventDetail = { mcpClientObjectId: string; data: JsonRPC }
export type RPCToolCallTextContent = { type: 'text'; text: string }
export type RPCToolCallImageAudioContent = { type: 'image' | 'audio'; data: string; mimeType: string }
export type RPCToolCallContentResource = { type: 'resource'; resource: { uri: string; mimeType: string; text: string } }
export type RPCToolCallContent = RPCToolCallTextContent | RPCToolCallImageAudioContent | RPCToolCallContentResource

const MAX_TOOL_PAGES = 100

function oauthUrl(value: string): URL {
  const url = new URL(value)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error(`Invalid OAuth URL: ${value}`)
  return url
}

const httpInfo = (response: Response): RPCRequestResult['http'] => ({
  status: response.status,
  headers: Object.fromEntries(response.headers.entries()),
})

export class MCPClient {
  mcpClientObjectId: string = createEntityId()
  sessionId: string | null = null
  initialized: boolean = false
  url: string
  sseEndpoint: string
  accessToken: string | null = null
  protocolVersion: '2025-03-26' | '2024-11-05' = '2025-03-26'
  private connections = new Set<AbortController>()
  private sseClosed: Promise<void>
  serverInfo: {
    protocolVersion: MCPClient['protocolVersion']
    capabilities: { [key: string]: unknown }
    serverInfo: { name: string; version: string }
    instructions?: string
  }
  private cachedTools: MCPTool[] = []
  registerRefreshToken:
    ((arg: { clientId: string; clientSecret: string; refreshToken: string; tokenUrl: string }) => void) | null = null
  getRefreshToken:
    (() => Promise<{ clientId: string; clientSecret: string; refreshToken: string; tokenUrl: string }>) | null = null
  constructor(url: string) {
    this.url = url
  }
  async connectSSE(stream: ReadableStream, abortController: AbortController) {
    this.connections.add(abortController)
    try {
      await this.readSSE(stream)
    } catch (error) {
      console.warn('MCP: SSE stream failed', error)
    } finally {
      this.connections.delete(abortController)
    }
  }
  private async readSSE(stream: ReadableStream) {
    for await (const { event, data } of parseSseStream(stream)) {
      if (!data) continue
      if (isDebugEnabled()) console.debug('MCP SSE Data', { event, data })
      let rpc: JsonRPC | JsonPing
      if (event === 'endpoint') {
        rpc = { jsonrpc: '2.0', id: 'connected', result: { endpoint: data.trim() } }
      } else {
        try {
          rpc = JSON.parse(data)
        } catch {
          continue
        }
        if (!rpc || typeof rpc !== 'object') continue
        if ('method' in rpc && rpc.method === 'ping') {
          await this.request('response', {}, { notifications: true, id: rpc.id })
          continue
        }
      }
      const detail: SseEventDetail = { mcpClientObjectId: this.mcpClientObjectId, data: rpc }
      document.dispatchEvent(new CustomEvent('mcp-sse', { detail }))
    }
  }
  async request(
    method: string,
    params?: unknown,
    options: { notifications?: boolean; id?: string | number; retried?: boolean } = {},
  ): Promise<RPCRequestResult> {
    const url = this.sseEndpoint ?? this.url
    const body =
      method === 'response'
        ? {
            jsonrpc: '2.0',
            id: options.id ?? createEntityId(),
            result: params,
          }
        : {
            jsonrpc: '2.0',
            id: options.id ?? createEntityId(),
            method: method,
            params: params,
          }
    if (method !== 'response') {
      if (options.notifications) {
        delete body.params
        delete body.id
      } else if (!params) delete body.params
    }
    try {
      const headers = {
        'Content-Type': 'application/json',
        Accept: this.sseEndpoint ? '*/*' : 'application/json, text/event-stream',
        ...this.sessionHeaders(),
      }
      const abortController = new AbortController()
      let responsePromise: Promise<RPCRequestResult> | null = null
      if (this.sseEndpoint && !options.notifications) {
        responsePromise = this.waitForSSE(body.id, { status: 200, headers: {} }, this.sseClosed)
      }
      const response = await fetchNative(url, {
        body: JSON.stringify(body),
        method: 'POST',
        headers,
        signal: abortController.signal,
      })
      if (this.sseEndpoint && options.notifications) {
        return {
          rpc: {
            jsonrpc: '2.0',
            id: body.id,
            result: null,
          },
          http: httpInfo(response),
        }
      }
      if (response.status > 299 && responsePromise) {
        const details: SseEventDetail = {
          mcpClientObjectId: this.mcpClientObjectId,
          data: {
            jsonrpc: '2.0',
            id: body.id,
            error: {
              code: response.status,
              message: response.statusText,
              data: {
                method: method,
                params: params,
              },
            },
          },
        }
        document.dispatchEvent(new CustomEvent('mcp-sse', { detail: details }))
      }
      if (responsePromise) return responsePromise
      const expired = (this.sessionId && response.status === 404) || (this.accessToken && response.status === 401)
      if (expired && !options.retried) {
        const reconnect = this.initialized
        this.destroy()
        if (reconnect) await this.handshake()
        return this.request(method, params, { ...options, retried: true })
      }
      if (method === 'initialize' && response.headers.has('Mcp-Session-Id')) {
        this.sessionId = response.headers.get('Mcp-Session-Id')
      }
      const contentType = response.headers.get('Content-Type') || ''
      if (contentType.includes('text/event-stream')) {
        return this.waitForSSE(body.id, httpInfo(response), this.connectSSE(response.body, abortController))
      }
      if (!contentType.includes('application/json')) {
        return {
          rpc: {
            jsonrpc: '2.0',
            id: body.id,
            error: {
              code: -32603,
              message: 'Invalid Content-Type',
              data: {
                contentType: contentType,
              },
            },
          },
          http: httpInfo(response),
        }
      }
      return {
        rpc: await response.json(),
        http: httpInfo(response),
      }
    } catch {
      return {
        rpc: {
          jsonrpc: '2.0',
          id: '',
          error: {
            code: 500,
            message: 'Internal Error',
          },
        },
        http: {
          status: 500,
          headers: {},
        },
      }
    }
  }
  private sessionHeaders(): Record<string, string> {
    return {
      ...(this.sessionId ? { 'Mcp-Session-Id': this.sessionId } : {}),
      ...(this.accessToken ? { Authorization: `Bearer ${this.accessToken}` } : {}),
    }
  }
  private waitForSSE(
    id: string | number,
    http: RPCRequestResult['http'],
    closed: Promise<void>,
  ): Promise<RPCRequestResult> {
    return new Promise(resolve => {
      const settle = (rpc: JsonRPC) => {
        document.removeEventListener('mcp-sse', listener)
        resolve({ rpc, http })
      }
      const listener = (event: CustomEvent<SseEventDetail>) => {
        const { mcpClientObjectId, data } = event.detail
        if (mcpClientObjectId === this.mcpClientObjectId && data.id === id) settle(data)
      }
      document.addEventListener('mcp-sse', listener)
      void closed.then(() =>
        settle({ jsonrpc: '2.0', id, error: { code: -32000, message: 'Connection closed before a response' } }),
      )
    })
  }
  private initialize() {
    return this.request('initialize', {
      protocolVersion: this.protocolVersion,
      capabilities: {},
      clientInfo: { name: 'RS-MCP-CLIENT', version: '1.0.0' },
    })
  }
  checkHandshake() {
    return this.initialized ? this.serverInfo : this.handshake()
  }
  async handshake() {
    if (isDebugEnabled()) console.debug('MCP Handshake', this.url, this.mcpClientObjectId)
    this.protocolVersion = '2025-03-26'
    let { rpc: d, http } = await this.initialize()
    if (http.status === 404) {
      console.warn('MCP: Streamed transport not supported, falling back to SSE')
      this.protocolVersion = '2024-11-05'
      const abortController = new AbortController()
      const connection = await fetchNative(this.url, {
        method: 'GET',
        headers: { Accept: 'text/event-stream', ...this.sessionHeaders() },
        signal: abortController.signal,
      })
      if (connection.status !== 200) {
        throw new Error(`Failed to connect to MCP server: ${connection.status} ${connection.statusText}`)
      }
      const closed = this.connectSSE(connection.body, abortController)
      this.sseClosed = closed
      // Every reply arrives on this stream, so the next call must connect again once it ends.
      void closed.then(() => {
        if (this.sseClosed === closed) this.destroy()
      })
      const connectionResult = await this.waitForSSE('connected', httpInfo(connection), closed)
      const endpoint = (connectionResult.rpc.result as { endpoint?: string })?.endpoint
      if (!endpoint) throw new Error('Failed to get endpoint from MCP server')
      const endpointUrl = new URL(endpoint, this.url)
      // Requests to the endpoint carry the access token.
      if (endpointUrl.origin !== new URL(this.url).origin) throw new Error('MCP server sent a cross-origin endpoint')
      this.sseEndpoint = endpointUrl.toString()
      ;({ rpc: d, http } = await this.initialize())
    }
    if (http.status === 401) {
      await this.oauthLogin()
      return this.handshake()
    }
    const info = d?.result as MCPClient['serverInfo']
    if (info?.serverInfo) {
      this.serverInfo = info
      await this.request('notifications/initialized', null, {
        notifications: true,
      })
      if (info.protocolVersion !== '2025-03-26' && info.protocolVersion !== '2024-11-05') {
        console.warn('MCP Server is using an unsupported protocol version', info.protocolVersion)
      } else {
        this.protocolVersion = info.protocolVersion
      }
      if (isDebugEnabled()) console.debug('MCP Handshake Successful', this.serverInfo, this.mcpClientObjectId)
      this.initialized = true
      return this.serverInfo
    } else {
      throw 'MCP Handshake Failed'
    }
  }
  async oauthLogin() {
    const refresh = await this.getRefreshToken?.()
    if (refresh) {
      const response = await fetchNative(refresh.tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: refresh.refreshToken,
          client_id: refresh.clientId,
          client_secret: refresh.clientSecret,
        }).toString(),
      })
      if (response.ok) {
        const token = await response.json()
        if (token.access_token) {
          this.accessToken = token.access_token
          if (token.refresh_token) this.registerRefreshToken?.({ ...refresh, refreshToken: token.refresh_token })
          return
        }
      }
    }
    if (!(await alertTOS())) throw new Error('RisuAI Terms of Service not accepted')
    const OauthDiscovery = new URL(this.url)
    OauthDiscovery.pathname = '/.well-known/oauth-authorization-server'
    const oauthResponse = await fetchNative(OauthDiscovery.toString(), {
      method: 'GET',
      headers: {
        Accept: 'application/json',
      },
    })
    let discoveryURLS = {
      authorization_endpoint: OauthDiscovery.origin + '/authorize',
      token_endpoint: OauthDiscovery.origin + '/token',
      registration_endpoint: OauthDiscovery.origin + '/register',
    }
    if (oauthResponse.status === 200) discoveryURLS = { ...discoveryURLS, ...(await oauthResponse.json()) }
    const authUrl = oauthUrl(discoveryURLS.authorization_endpoint)
    const tokenEndpoint = oauthUrl(discoveryURLS.token_endpoint).href
    const registrationEndpoint = oauthUrl(discoveryURLS.registration_endpoint).href
    const redirectURL = 'https://account.sionyw.com/oauthhelper'
    const registerResponse = await fetchNative(registrationEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        client_name: 'RS-MCP-CLIENT',
        redirect_uris: [redirectURL],
        response_types: ['code'],
        grant_types: ['authorization_code'],
        token_endpoint_auth_method: 'client_secret_basic',
      }),
    })
    if (registerResponse.status !== 201) throw new Error('Failed to register client with OAuth server')
    const clientData = await registerResponse.json()
    const code_verifier = (createEntityId() + createEntityId()).replace(/-/g, '')
    const sha256 = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code_verifier))
    const code_challenge = Buffer.from(sha256)
      .toString('base64')
      .replace(/=/g, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
    authUrl.searchParams.set('client_id', clientData.client_id)
    authUrl.searchParams.set('response_type', 'code')
    authUrl.searchParams.set('redirect_uri', redirectURL)
    authUrl.searchParams.set('scope', '')
    const state = createEntityId()
    authUrl.searchParams.set('state', state)
    authUrl.searchParams.set('code_challenge', code_challenge)
    authUrl.searchParams.set('code_challenge_method', 'S256')
    openURL(authUrl.toString())
    const code = await alertInput('Input Authorization Code')
    const authHelperResponse = await fetchNative(`${redirectURL}/api`, {
      method: 'POST',
      body: JSON.stringify({
        code: code,
      }),
      headers: {
        Accept: 'application/json',
      },
    })
    const authHelperResponseJson = await authHelperResponse.json()
    if (authHelperResponseJson.success !== true) throw new Error('Failed to get authorization code from helper')
    const payload = authHelperResponseJson.payload
    if (payload?.state !== state) throw new Error('OAuth state mismatch')
    const tokenResponse = await fetchNative(tokenEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: payload.code || '',
        redirect_uri: redirectURL,
        client_id: clientData.client_id,
        client_secret: clientData.client_secret,
        code_verifier: code_verifier,
      }).toString(),
    })
    if (tokenResponse.status !== 200) throw new Error('Failed to exchange authorization code for access token')
    const tokenData = await tokenResponse.json()
    if (!tokenData.access_token) throw new Error('OAuth server returned no access token')
    if (tokenData.refresh_token) {
      this.registerRefreshToken?.({
        clientId: clientData.client_id,
        clientSecret: clientData.client_secret,
        refreshToken: tokenData.refresh_token,
        tokenUrl: tokenEndpoint,
      })
    }
    this.accessToken = tokenData.access_token
  }
  async getToolList(): Promise<MCPTool[]> {
    await this.checkHandshake()
    if (!this.serverInfo.capabilities?.tools) return []
    if (this.cachedTools.length > 0) return this.cachedTools
    // Keyed by name because a server that ignores cursors keeps sending the same page.
    const tools = new Map<string, MCPTool>()
    const cursors = new Set<string>()
    let cursor: string | undefined
    for (let count = 0; count < MAX_TOOL_PAGES; count++) {
      const response = await this.request('tools/list', cursor ? { cursor } : {})
      if (isDebugEnabled()) console.debug('MCP Tools List Response', response)
      const page = response.rpc.result as { tools?: MCPTool[]; nextCursor?: string }
      // A failed page must not be cached as the full list.
      if (!page?.tools) return [...tools.values()]
      for (const tool of page.tools) tools.set(tool.name, tool)
      cursor = page.nextCursor
      if (!cursor || cursors.has(cursor)) break
      cursors.add(cursor)
    }
    this.cachedTools = [...tools.values()]
    return this.cachedTools
  }
  async callTool(toolName: string, args: unknown): Promise<RPCToolCallContent[]> {
    await this.checkHandshake()
    if (!this.serverInfo.capabilities?.tools) throw new Error('MCP Server does not support tools')
    const response = await this.request('tools/call', { name: toolName, arguments: args })
    if (response.rpc.error) return textResult(`Error calling ${toolName}: ${JSON.stringify(response.rpc.error)}`)
    return (response.rpc?.result as { content: RPCToolCallContent[] })?.content
  }
  destroy() {
    this.initialized = false
    this.sessionId = null
    this.accessToken = null
    this.sseEndpoint = null
    this.sseClosed = null
    this.cachedTools = []
    for (const connection of this.connections) connection.abort()
  }
}
