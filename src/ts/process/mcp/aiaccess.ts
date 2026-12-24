import type { OpenAIChat } from '../index.svelte'
import { requestChatData } from '../request/request'
import { MCPClientLike, textResult, tool, type MCPToolContext } from './internalmcp'
import type { MCPTool, RPCToolCallContent } from './mcplib'

export class AIAccessClient extends MCPClientLike {
  constructor() {
    super('AI Access Client', 'Client for accessing AI services and tools.')
  }
  async getToolList(): Promise<MCPTool[]> {
    return [
      tool(
        'runLLM',
        'Run a large language model (LLM) with specified parameters.',
        {
          model: {
            type: 'string',
            description: 'The type of the LLM to use. "normal" for full model, "lite" for a smaller, faster model.',
            enum: ['normal', 'lite'],
          },
          messages: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                role: {
                  type: 'string',
                  enum: ['user', 'assistant', 'system'],
                  description: 'The role of the message sender.',
                },
                content: { type: 'string', description: 'The content of the message.' },
              },
              required: ['role', 'content'],
            },
            description: 'Messages to send to the LLM.',
          },
        },
        ['model', 'messages'],
      ),
    ]
  }
  async callTool(
    methodName: string,
    args: { model: string; messages: Pick<OpenAIChat, 'content' | 'role'>[] },
    { character, chat }: MCPToolContext,
  ): Promise<RPCToolCallContent[]> {
    if (methodName === 'runLLM') {
      const { model, messages } = args
      if (!model || !messages || !Array.isArray(messages)) {
        return textResult('Invalid arguments for runLLM. Please provide a valid model and messages.')
      }
      const r = await requestChatData(
        {
          formated: messages.map(msg => ({
            role: msg.role,
            content: msg.content,
          })),
          bias: {},
          currentChar: character,
          currentChat: chat,
        },
        model === 'lite' ? 'otherAx' : 'model',
      )
      return textResult(JSON.stringify({ success: r.type === 'success', message: r.result }))
    }
    return textResult(`Method ${methodName} not found.`)
  }
}
