// Keep the MCP name user-facing even for internal tools.

import type { MCPClient, MCPTool, RPCToolCallContent, RPCToolCallTextContent } from './mcplib'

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

export class MCPClientLike {
  url: string
  serverInfo: MCPClient['serverInfo']
  constructor(url: string) {
    this.url = url
    this.serverInfo = {
      protocolVersion: '2025-03-26',
      capabilities: { tools: {} },
      serverInfo: { name: 'Internal Tool', version: '1.0.0' },
    }
  }
  async checkHandshake() {
    return this.serverInfo
  }
  async getToolList(): Promise<MCPTool[]> {
    return []
  }
  async callTool(toolName: string, _args: unknown): Promise<RPCToolCallContent[]> {
    return textResult(`Tool ${toolName} not implemented`)
  }
  destroy() {
    // No cleanup needed for internal tools
  }
}
