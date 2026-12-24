// @vitest-environment happy-dom
import type { RisuModule } from 'src/ts/process/modules'
import type { character } from 'src/ts/storage/database.svelte'
import { DBState } from 'src/ts/stores.svelte'
import { beforeEach, expect, test, vi } from 'vitest'
import type { RPCToolCallTextContent } from '../mcplib'
import { ModuleHandler } from './modules'
import { CharacterHandler } from './characters'
import { alertConfirm } from 'src/ts/alert.svelte'

//#region module mocks

vi.mock(import('katex'), () => ({}))

vi.mock(import('src/ts/alert.svelte'), () => ({
  alertConfirm: vi.fn(),
}))

vi.mock(import('src/ts/stores.svelte'), () => {
  return {
    DBState: {
      db: {
        characters: [],
        enabledModules: [],
        modules: [],
      },
    },
    selIdState: {
      selId: 0,
    },
  } as typeof import('src/ts/stores.svelte')
})

//#endregion

const makeModule = (name: string): RisuModule => ({
  backgroundEmbedding: '<style>abc</style>',
  customModuleToggle: 'a=b\nc=d',
  id: name,
  description: `${name}Description`,
  lorebook: [],
  lowLevelAccess: false,
  name,
  regex: [],
  trigger: [],
})

const makeToolResponse = (text: unknown): RPCToolCallTextContent[] => [
  {
    text: typeof text === 'string' ? text : JSON.stringify(text),
    type: 'text',
  },
]

beforeEach(() => {
  vi.resetAllMocks()
})

test('clears scoped connections when MCP enables a module globally', async () => {
  const previous = DBState.db
  try {
    DBState.db = {
      modules: [makeModule('target')],
      enabledModules: [],
      characters: [{ modules: ['target'], chats: [{ modules: ['target'] }] }],
    } as typeof DBState.db
    vi.mocked(alertConfirm).mockResolvedValue(true)
    await new ModuleHandler().handle('risu-set-module-info', { id: 'target', data: { enabled: true } })
    expect(DBState.db.enabledModules).toEqual(['target'])
    expect(DBState.db.characters[0].modules).toEqual([])
    expect(DBState.db.characters[0].chats[0].modules).toEqual([])
  } finally {
    DBState.db = previous
  }
})

test.each(['module', 'character'] as const)(
  'requires consent before changing %s scripts and lorebooks',
  async target => {
    const module = makeModule('sample')
    const char = { name: 'sample', chaId: 'sample', globalLore: [], customscript: [] }
    DBState.db.modules = [module]
    DBState.db.characters = [char as unknown as character]
    const handler = target === 'module' ? new ModuleHandler() : new CharacterHandler()
    const suffix = target === 'module' ? 'regex-script' : 'regex-scripts'
    const args = { id: 'sample', name: 'entry', content: 'example', in: 'pattern' }
    for (const [resource, items] of [
      ['lorebook', target === 'module' ? module.lorebook : char.globalLore],
      [suffix, target === 'module' ? module.regex : char.customscript],
    ] as const) {
      const set = `risu-set-${target}-${resource}`
      const remove = `risu-delete-${target}-${resource}`
      vi.mocked(alertConfirm)
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(true)
      expect(await handler.handle(set, args, {})).toEqual(makeToolResponse('Access denied by user.'))
      expect(items).toHaveLength(0)
      await handler.handle(set, args, {})
      expect(items).toMatchObject([{ comment: 'entry' }])
      await handler.handle(remove, args, {})
      expect(items).toHaveLength(1)
      await handler.handle(remove, args, {})
      expect(items).toHaveLength(0)
    }
  },
)
