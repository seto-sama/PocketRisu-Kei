// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest'
import { makeTestChat } from '../../storage/__testChat'
import type { character, Chat, Database } from '../../storage/database.svelte'
import { DBState, selectCharacter } from '../../stores.svelte'
import { callTool, getTools } from './mcp'
import { registeredCustomPluginMCPs, registerMCPModule } from './pluginmcp'

const plugin = 'plugin:open'
const register = (name: string) =>
  registerMCPModule(
    { identifier: plugin, name: 'open', version: '1', description: '' },
    async () => [{ name, description: '', inputSchema: {} }],
    async () => [{ type: 'text', text: name }],
  )

let owner: character
let chat: Chat

beforeEach(() => {
  vi.clearAllMocks()
  const target = makeTestChat({
    id: 'target',
    modules: ['internal:dice'],
  })
  DBState.db = {
    modules: ['internal:dice', plugin].map(url => ({ id: url, mcp: { url } })),
    characters: [
      { chaId: 'a', name: 'Alpha', chats: [makeTestChat(), target] },
      { chaId: 'b', chats: [makeTestChat({ id: 'open', modules: [plugin] })] },
    ],
  } as Database
  selectCharacter(1)
  owner = DBState.db.characters[0]
  chat = owner.chats[1]
})

it('exposes and dispatches a built-in tool enabled for the sending chat', async () => {
  expect(await getTools(owner, chat)).toMatchObject([{ name: 'rollDice', mcpURL: 'internal:dice' }])
  expect(await callTool('rollDice', { notation: '2d1+3' }, owner, chat)).toMatchObject([
    { text: expect.stringContaining('2d1+3: 5') },
  ])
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
