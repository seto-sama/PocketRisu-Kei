// @vitest-environment happy-dom
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { makeTestChat } from '../../storage/__testChat'
import { isChatWorkingCopyDirty } from '../../storage/chatWorkingCopy'
import type { character, Chat, Database } from '../../storage/database.svelte'
import { DBState, selectCharacter } from '../../stores.svelte'
import { requestImmediateSave } from '../../globalApi.svelte'
import { requestChatData } from '../request/request'
import { callTool, getTools } from './mcp'
import { registeredCustomPluginMCPs, registerMCPModule } from './pluginmcp'

vi.mock('../request/request', () => ({ requestChatData: vi.fn(async () => ({ type: 'success', result: 'reply' })) }))
vi.mock('../memory/hypamemory', () => ({
  HypaProcesser: class {
    async embedDocuments() {}
    async similaritySearch(query: string) {
      return [query]
    }
  },
}))
vi.mock('src/ts/alert.svelte', () => ({ alertConfirm: async () => true, alertInput: async () => 'synthetic' }))
vi.mock(import('../../globalApi.svelte'), async importOriginal => ({
  ...(await importOriginal()),
  requestImmediateSave: vi.fn(),
}))

const tools = {
  'internal:aiaccess': 'runLLM',
  'internal:risuai': 'risu-get-chat-history',
  'internal:fs': 'fs_read_file',
  'internal:googlesearch': 'google_search',
  'internal:dice': 'rollDice',
  'internal:graphmem': 'readMemory',
}
const plugin = 'plugin:open'
const register = (name: string) =>
  registerMCPModule(
    { identifier: plugin, name: 'open', version: '1', description: '' },
    async () => [{ name, description: '', inputSchema: {} }],
    async () => [{ type: 'text', text: name }],
  )

let owner: character
let chat: Chat
const invoke = (name: string, args: object) => callTool(name, args, owner, chat)

beforeEach(() => {
  vi.clearAllMocks()
  const target = makeTestChat({
    id: 'target',
    modules: ['internal:aiaccess', 'internal:risuai', 'internal:graphmem'],
    message: [{ role: 'user', data: 'target message' }],
  })
  DBState.db = {
    modules: [...Object.keys(tools), plugin].map(url => ({ id: url, mcp: { url } })),
    characters: [
      { chaId: 'a', name: 'Alpha', chats: [makeTestChat(), target] },
      { chaId: 'b', chats: [makeTestChat({ id: 'open', modules: [plugin] })] },
    ],
  } as Database
  selectCharacter(1)
  owner = DBState.db.characters[0]
  chat = owner.chats[1]
})

it('exposes and dispatches the built-in tools enabled for the sending chat', async () => {
  const root = { getFileHandle: async () => ({ getFile: async () => new File(['테스트'], 'sample.txt') }) }
  vi.stubGlobal('showDirectoryPicker', async () => root)
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  chat.modules = Object.keys(tools)
  const available = await getTools(owner, chat)
  for (const [mcpURL, name] of Object.entries(tools)) {
    expect(available).toContainEqual(expect.objectContaining({ name, mcpURL }))
  }
  expect(await invoke('fs_read_file', { path: 'sample.txt' })).toEqual([{ type: 'text', text: '테스트' }])
})

it('reads the sending chat and character when the tool omits an id', async () => {
  expect(await invoke('risu-get-chat-history', { id: '' })).toMatchObject([
    { text: expect.stringContaining('target message') },
  ])
  expect(await invoke('risu-get-character-info', { id: '', fields: ['name'] })).toMatchObject([
    { text: '{"name":"Alpha"}' },
  ])
})

it('persists graph memory on the sending chat', async () => {
  await invoke('writeMemory', { name: 'entry', summary: 'saved summary' })
  expect(isChatWorkingCopyDirty(owner.chaId, chat.id)).toBe(true)
  const read = await invoke('readMemory', { query: ['entry'] })
  expect(read).toMatchObject([{ text: expect.stringContaining('saved summary') }])
  expect(DBState.db.characters[1].chats[0].scriptstate).toBeUndefined()
})

it('forwards the sending chat to nested model requests', async () => {
  await invoke('runLLM', { model: 'normal', messages: [{ role: 'user', content: 'text' }] })
  expect(vi.mocked(requestChatData).mock.lastCall![0]).toMatchObject({ currentChar: owner, currentChat: chat })
})

it.each(['disabled', 'deleted'])('keeps a plugin until its last chat is %s', async change => {
  await register('openTool')
  expect((await getTools()).map(tool => tool.name)).toEqual(['openTool'])
  const destroyed = vi.spyOn(registeredCustomPluginMCPs.get(plugin), 'destroy')
  expect((await getTools(owner, chat)).map(tool => tool.name)).not.toContain('openTool')
  expect(destroyed).not.toHaveBeenCalled()
  const [, open] = DBState.db.characters
  if (change === 'disabled') open.chats[0].modules = []
  else open.chats = []
  await getTools(owner, chat)
  expect(destroyed).toHaveBeenCalledOnce()
})

it('uses the client a reloaded plugin registers', async () => {
  await register('oldTool')
  expect((await getTools()).map(tool => tool.name)).toEqual(['oldTool'])
  await register('newTool')
  expect((await getTools()).map(tool => tool.name)).toEqual(['newTool'])
  expect(await callTool('newTool', {})).toEqual([{ type: 'text', text: 'newTool' }])
})

it('validates edits before saving a renamed character by id', async () => {
  const edit = (data: object) => invoke('risu-set-character-info', { id: 'Alpha', data })
  await edit({ name: 'partial', alternateGreetings: 42 })
  expect(owner.name).toBe('Alpha')
  expect(requestImmediateSave).not.toHaveBeenCalled()
  await edit({ name: 'renamed' })
  expect(owner.name).toBe('renamed')
  expect(requestImmediateSave).toHaveBeenCalledExactlyOnceWith({ characterIds: ['a'] })
})
