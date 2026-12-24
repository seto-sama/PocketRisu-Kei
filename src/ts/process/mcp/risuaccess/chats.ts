import { textResult, tool, type MCPToolContext } from '../internalmcp'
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
    { id, count = 20, offset = 0 }: { id: string; count?: number; offset?: number },
    { character, chat }: MCPToolContext,
  ): Promise<RPCToolCallContent[] | null> {
    if (toolName !== 'risu-get-chat-history') return null
    const char = getCharacter(id || character?.chaId)
    if (!char) return characterNotFound(id)
    const room =
      char.chaId === character?.chaId && chat
        ? char.chats.find(room => room.id === chat.id)
        : char.chats[getChatPage(char)]
    if (!room) return textResult('Error: The chat is no longer available.')
    const history = page([...room.message].reverse(), count, offset)
    const ordered = history.map(entry => ({
      type: 'text',
      text: `${entry.role === 'char' ? char.name : 'User'}: ${entry.data}`,
    }))
    return textResult(JSON.stringify(ordered))
  }
}
