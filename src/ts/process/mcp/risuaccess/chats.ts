import { textResult, tool } from '../internalmcp'
import { getChatPage } from 'src/ts/storage/chatSelection.svelte'
import { type MCPTool, MCPToolHandler, type RPCToolCallContent } from '../mcplib'
import { getCharacter, characterNotFound, page } from './utils'

export class ChatHandler extends MCPToolHandler {
  getTools(): MCPTool[] {
    return [
      tool(
        'risu-get-chat-history',
        'Get the chat history with user and a Risuai character. ordered by time, newest first.',
        {
          id: {
            type: 'string',
            description:
              'The ID or name of the Risuai character. This can be a character name or ID. if its blank string, it will use the current character.',
          },
          count: {
            type: 'integer',
            description: 'The number of chat history entries to retrieve. maximum and default is 20.',
            default: 20,
          },
          offset: {
            type: 'integer',
            description: 'The offset to start retrieving chat history entries from. This is useful for pagination.',
          },
        },
        ['id'],
      ),
    ]
  }
  async handle(
    toolName: string,
    args: { id: string; count?: number; offset?: number },
  ): Promise<RPCToolCallContent[] | null> {
    if (toolName === 'risu-get-chat-history') return await this.getChatHistory(args.id, args.count, args.offset)
    return null
  }
  async getChatHistory(id: string, count: number = 20, offset: number = 0): Promise<RPCToolCallContent[]> {
    const char = getCharacter(id)
    if (!char) return characterNotFound(id)
    const reversedMessages = [...char.chats[getChatPage(char)].message].reverse()
    const history = page(reversedMessages, count, offset)
    const ordered = history.map(entry => ({
      type: 'text',
      text: `${entry.role === 'char' ? char.name : 'User'}: ${entry.data}`,
    }))
    return textResult(JSON.stringify(ordered))
  }
}
