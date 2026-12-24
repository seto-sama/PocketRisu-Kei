// Keep the MCP name user-facing even for internal tools.

import type { character, Chat } from 'src/ts/storage/database.svelte'
import type { MCPClient, MCPTool, RPCToolCallContent, RPCToolCallTextContent } from './mcplib'

/** The requesting chat, which may not be the open one. */
export type MCPToolContext = { character?: character; chat?: Chat }

export function tool(
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[],
): MCPTool {
  return { description, inputSchema: { properties, required, type: 'object' }, name }
}

export function textResult(text: string): RPCToolCallTextContent[] {
  return [{ type: 'text', text }]
}

export abstract class MCPClientLike {
  serverInfo: MCPClient['serverInfo']
  constructor(name: string, instructions: string, version = '1.0.0') {
    this.serverInfo = {
      protocolVersion: '2025-03-26',
      capabilities: { tools: {} },
      serverInfo: { name, version },
      instructions,
    }
  }
  async checkHandshake() {
    return this.serverInfo
  }
  abstract getToolList(): Promise<MCPTool[]>
  abstract callTool(toolName: string, args: unknown, context: MCPToolContext): Promise<RPCToolCallContent[]>
  destroy() {
    // No cleanup needed for internal tools
  }
}
