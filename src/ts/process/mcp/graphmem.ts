import { getChatVarOf, setChatVarOf } from 'src/ts/parser/chatVar.svelte'
import { resolveTriggerOrigin, saveTriggerChat } from '../triggerOrigin'
import { MCPClientLike, textResult, tool, type MCPToolContext } from './internalmcp'
import type { MCPTool, RPCToolCallContent } from './mcplib'
import { HypaProcesser } from '../memory/hypamemory'

type GraphIndex = { name: string; summary: string; connections: string[] }
type WriteMemory = Pick<GraphIndex, 'name' | 'summary'> & { connections?: string[] }
type ReadMemory = { query: string[]; search_depth?: number; threshold?: number }

export class GraphMemClient extends MCPClientLike {
  constructor() {
    super('GraphMem', 'Memory management using graph database.')
  }
  async getToolList(): Promise<MCPTool[]> {
    return [
      tool(
        'writeMemory',
        'Write a memory entry to the graph database.',
        {
          name: { type: 'string', description: 'The name of the memory entry.' },
          summary: { type: 'string', description: 'A brief summary of the memory entry.' },
          connections: {
            type: 'array',
            items: { type: 'string', description: 'Names of related memory entries.' },
            description: 'Connections to other memory entries.',
          },
        },
        ['name', 'summary'],
      ),
      tool(
        'readMemory',
        'Read a memory entry from the graph database.',
        {
          query: {
            type: 'array',
            items: { type: 'string' },
            description: 'The query terms to search for memory entries.',
          },
          search_depth: {
            type: 'number',
            description: 'The depth of connections to explore in the graph. default is 2.',
          },
        },
        ['query'],
      ),
    ]
  }
  async callTool(
    toolName: string,
    args: WriteMemory | ReadMemory,
    { character, chat }: MCPToolContext,
  ): Promise<RPCToolCallContent[]> {
    try {
      const target = { characterId: character?.chaId, chatId: chat?.id }
      const origin = resolveTriggerOrigin(target)
      if (!origin) return textResult('Error: The chat is no longer available.')
      let graph: GraphIndex[] = []
      try {
        graph = JSON.parse(getChatVarOf(origin.chat, 'graphmem_graph', origin.character.defaultVariables))
      } catch {}
      if (toolName === 'readMemory') return await this.handleReadMemory(args as ReadMemory, graph)
      if (toolName !== 'writeMemory') return textResult(`Unknown tool: ${toolName}`)
      const { name, summary, connections = [] } = args as WriteMemory
      graph.push({ name, summary, connections })
      setChatVarOf(origin.chat, 'graphmem_graph', JSON.stringify(graph))
      await saveTriggerChat(target)
      return textResult(`Memory entry "${name}" written successfully.`)
    } catch (error) {
      return textResult(`Error: ${error instanceof Error ? error.message : 'Unknown error occurred'}`)
    }
  }
  private async handleReadMemory({ query, search_depth = 2 }: ReadMemory, graph: GraphIndex[]) {
    if (!Array.isArray(query) || query.length === 0) return textResult(`Query must be a non-empty array of strings.`)
    if (!Array.isArray(graph) || graph.length === 0) return textResult(`No memory entries found in the graph database.`)
    const processer = new HypaProcesser()
    await processer.embedDocuments(graph.map(g => g.name))
    const results: { queryTerm: string; entries: GraphIndex[] }[] = []
    for (let i = 0; i < query.length; i++) {
      let currentEntries: GraphIndex[] = []
      let toSearch: string[] = [query[i]]
      for (let depth = 0; depth < search_depth; depth++) {
        const newEntries: GraphIndex[] = []
        for (const searchTerm of toSearch) {
          const searched = await processer.similaritySearch(searchTerm)
          for (const entry of searched) {
            const found = graph.find(g => g.name === entry)
            if (found && !currentEntries.includes(found)) newEntries.push(found)
          }
        }
        currentEntries = currentEntries.concat(newEntries)
        toSearch = newEntries.flatMap(e => e.connections)
      }
      results.push({ queryTerm: query[i], entries: currentEntries })
    }
    return textResult(JSON.stringify(results, null, 2))
  }
}
