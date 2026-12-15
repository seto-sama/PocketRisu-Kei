// Keep the MCP name user-facing even for internal tools.

import type { MCPTool, RPCToolCallContent } from './mcplib'

export class MCPClientLike {
    url: string
    serverInfo: {
        protocolVersion: string
        capabilities: {
            [key: string]: any
        }
        serverInfo: {
            name: string
            version: string
        }
        instructions?: string
    }

    constructor(url: string) {
        this.url = url
        this.serverInfo = {
            protocolVersion: '2025-03-26',
            capabilities: {
                tools: {},
            },
            serverInfo: {
                name: 'Internal Tool',
                version: '1.0.0',
            },
        }
    }

    async checkHandshake() {
        return this.serverInfo
    }

    async getToolList(): Promise<MCPTool[]> {
        return []
    }

    async callTool(toolName: string, _args: any): Promise<RPCToolCallContent[]> {
        return [
            {
                type: 'text',
                text: `Tool ${toolName} not implemented`,
            },
        ]
    }

    destroy() {
        // No cleanup needed for internal tools
    }
}
