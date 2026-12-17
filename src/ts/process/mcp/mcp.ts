import { getDatabase } from 'src/ts/storage/database.svelte'
import { MCPClient, type MCPTool, type RPCToolCallContent } from './mcplib'
import { DBState } from 'src/ts/stores.svelte'
import { getModuleMcps } from '../modules'
import { notifySuccess, notifyError } from 'src/ts/alert.svelte'
import { createEntityId } from 'src/ts/id'
import { type MCPClientLike, textResult } from './internalmcp'
import { registeredCustomPluginMCPs } from './pluginmcp'
import { makeEncodedStorageKey, readPersistentJson, writePersistentJson } from 'src/ts/storage/persistentKv'

export type MCPToolWithURL = MCPTool & { mcpURL: string }
const MCPs: Record<string, MCPClient | MCPClientLike> = Object.create(null)
export const builtInMCPs = [
  {
    id: 'internal:aiaccess',
    label: 'aiAccess',
    create: async () => new (await import('./aiaccess')).AIAccessClient(),
  },
  {
    id: 'internal:risuai',
    label: 'risuAccess',
    create: async () => new (await import('./risuaccess')).RisuAccessClient(),
  },
  {
    id: 'internal:fs',
    label: 'fileSystem',
    create: async () => new (await import('./filesystemclient')).FileSystemClient(),
  },
  {
    id: 'internal:googlesearch',
    label: 'googleSearch',
    create: async () => new (await import('./googlesearchclient')).GoogleSearchClient(),
  },
  { id: 'internal:dice', label: 'dice', create: async () => new (await import('./dice')).DiceClient() },
  {
    id: 'internal:graphmem',
    label: 'graphMemory',
    create: async () => new (await import('./graphmem')).GraphMemClient(),
  },
] as const

async function initializeMCPs(additionalMCPs: string[] = []) {
  const mcpUrls = new Set([...getModuleMcps(), ...additionalMCPs])
  for (const mcp of mcpUrls) {
    if (MCPs[mcp]) continue
    const builtIn = builtInMCPs.find(entry => entry.id === mcp)
    const local = builtIn ? await builtIn.create() : registeredCustomPluginMCPs.get(mcp)
    if (local) {
      await local.checkHandshake()
      MCPs[mcp] = local
      continue
    }
    let mcpUrl = mcp
    if (mcp.startsWith('stdio:')) {
      const MCPJSON = mcp.slice('stdio:'.length)
      try {
        const MCPData = JSON.parse(MCPJSON)
        if (MCPData.url) {
          mcpUrl = MCPData.url
        } else if (MCPData.command && MCPData.args) {
          throw new Error('stdio command MCPs are not supported. Use an HTTP or HTTPS MCP URL instead.')
        } else {
          throw new Error('MCP JSON does not contain a valid URL')
        }
      } catch (error) {
        throw new Error(`Failed to parse MCP JSON: ${error}`, { cause: error })
      }
    }
    try {
      if (!mcpUrl.startsWith('https://') && !mcpUrl.startsWith('http://')) throw new Error('Invalid MCP URL')
      const mcpClient = new MCPClient(mcpUrl)
      mcpClient.registerRefreshToken = arg => DBState.db.authRefreshes.push({ url: mcp, ...arg })
      mcpClient.getRefreshToken = async () => DBState.db.authRefreshes.find(refresh => refresh.url === mcp)
      await mcpClient.checkHandshake()
      MCPs[mcp] = mcpClient
    } catch (error) {
      console.error(`Failed to initialize MCP at ${mcp}:`, error)
    }
  }
  for (const key of Object.keys(MCPs)) {
    if (!mcpUrls.has(key)) {
      MCPs[key].destroy()
      delete MCPs[key]
    }
  }
}

export async function getTools() {
  await initializeMCPs()
  const tools: MCPToolWithURL[] = []
  for (const [mcpURL, client] of Object.entries(MCPs)) {
    for (const tool of await client.getToolList()) tools.push({ ...tool, mcpURL })
  }
  return tools
}

export async function callTool(methodName: string, args: unknown): Promise<RPCToolCallContent[]> {
  await initializeMCPs()
  for (const client of Object.values(MCPs)) {
    if ((await client.getToolList()).some(tool => tool.name === methodName)) return client.callTool(methodName, args)
  }
  return textResult(`Tool ${methodName} not found on any MCP`)
}

export async function importMCPModule(source: string): Promise<boolean> {
  const x = source.trim()
  if (
    !x.startsWith('http://localhost') &&
    !x.startsWith('http://127') &&
    !x.startsWith('https:') &&
    !x.startsWith('internal:') &&
    !x.startsWith('stdio:') &&
    !x.startsWith('plugin:')
  ) {
    notifyError('Invalid URL')
    return false
  }
  const db = getDatabase()
  if (db.modules.some(module => module.mcp?.url === x)) {
    notifyError('MCP module is already imported')
    return false
  }
  try {
    await initializeMCPs([x])
    const meta = MCPs[x]?.serverInfo
    if (!meta) {
      notifyError('MCP module not found or invalid URL')
      return false
    }
    db.modules.push({
      name: meta.serverInfo.name,
      description: 'MCP from ' + x,
      mcp: {
        url: x,
      },
      id: createEntityId(),
      lorebook: [
        {
          comment: 'MCP Info',
          content: `@@mcp\n\n<MCP Info>Name:${meta.serverInfo.name}\nVersion:${meta.serverInfo.version}\nInst:${meta.instructions ?? 'None'}</MCP Info>`,
          key: '',
          alwaysActive: true,
          secondkey: '',
          insertorder: 0,
          mode: 'normal',
          selective: false,
        },
      ],
    })
    notifySuccess(`MCP module imported successfully!\nName: ${meta.serverInfo.name}`)
    return true
  } catch (error) {
    notifyError(error)
    return false
  }
}
export type toolCallData = { call: { id: string; name: string; arg: unknown }; response: RPCToolCallContent[] }
const toolCallCache = new Map<string, toolCallData>()
const toolCallCachePrefix = 'cache/mcp-tool-calls/'

export async function encodeToolCall(call: toolCallData) {
  call.call.id = call.call.id || createEntityId()
  toolCallCache.set(call.call.id, call)
  await writePersistentJson(makeEncodedStorageKey(toolCallCachePrefix, call.call.id), call)
  return `<tool_call>${call.call.id}\uf100${call.call.name}</tool_call>\n\n`
}

export async function decodeToolCall(text: string): Promise<toolCallData | undefined> {
  text = text.trim()
  if (text.startsWith('<tool_call>')) text = text.slice('<tool_call>'.length).trim()
  if (text.endsWith('</tool_call>')) text = text.slice(0, -'</tool_call>'.length).trim()
  const [callId] = text.split('\uf100')
  if (!callId) return undefined
  const cached = toolCallCache.get(callId)
  if (cached) return cached
  const persisted = await readPersistentJson<toolCallData>(makeEncodedStorageKey(toolCallCachePrefix, callId))
  if (persisted) toolCallCache.set(callId, persisted)
  return persisted ?? undefined
}
