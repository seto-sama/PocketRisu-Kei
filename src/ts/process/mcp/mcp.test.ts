// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'
import { callTool, getTools } from './mcp'

const urls = [
  'internal:aiaccess',
  'internal:risuai',
  'internal:fs',
  'internal:googlesearch',
  'internal:dice',
  'internal:graphmem',
]
vi.mock('../modules', () => ({ getModuleMcps: () => urls }))
vi.mock('../request/request', () => ({ requestChatData: vi.fn() }))
vi.mock('src/ts/alert.svelte', () => ({ alertInput: async () => 'synthetic' }))

it('resolves existing module URLs to their tools and dispatches calls to the matching client', async () => {
  const root = { getFileHandle: async () => ({ getFile: async () => new File(['테스트'], 'sample.txt') }) }
  vi.stubGlobal(
    'showDirectoryPicker',
    vi.fn(async () => root),
  )
  try {
    const tools = await getTools()
    const names = ['runLLM', 'risu-get-chat-history', 'fs_read_file', 'google_search', 'rollDice', 'readMemory']
    for (const [i, name] of names.entries()) {
      expect(tools).toContainEqual(expect.objectContaining({ name, mcpURL: urls[i] }))
    }
    expect(await callTool('fs_read_file', { path: 'sample.txt' })).toEqual([{ type: 'text', text: '테스트' }])
    expect(window.showDirectoryPicker).toHaveBeenCalledOnce()
  } finally {
    vi.unstubAllGlobals()
  }
})
