import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Chat, character, loreBook, Message } from '../storage/database.svelte'

const mocks = vi.hoisted(() => ({
  cbsParser: vi.fn(),
  tokenize: vi.fn(),
  getChatVar: vi.fn(),
  setChatVar: vi.fn(),
  DBState: { db: { loreBookDepth: 10, loreBookToken: 100, disableGlobalLorebookRecursiveScanning: false } },
  selIdState: { selId: 0 },
}))

vi.mock(import('../debug'), () => ({ isDebugEnabled: () => false }))
vi.mock(import('../storage/chatSelection.svelte'), () => ({ getChatPage: () => 0 }))
vi.mock(import('../parser/chatVar.svelte'), () => ({
  getChatVarOf: mocks.getChatVar,
  setChatVarOf: mocks.setChatVar,
}))
vi.mock('../stores.svelte', () => ({ DBState: mocks.DBState, selIdState: mocks.selIdState }))
vi.mock(import('../util'), () => ({ pickHashRand: () => 0, selectSingleImportFile: vi.fn() }))
vi.mock(import('../alert.svelte'), () => ({ alertError: vi.fn(), notifySuccess: vi.fn() }))
vi.mock('../../lang', () => ({
  language: {
    devToolPreview: {
      messageSource: 'message {index}',
      recursiveLorebookSource: 'recursive {name}',
    },
    loreBook: 'Lorebook',
  },
}))
vi.mock(import('../globalApi.svelte'), () => ({ downloadFile: vi.fn(), requestImmediateSave: vi.fn() }))
vi.mock(import('../storage/chatStorage'), () => ({ ensureChatHydrated: vi.fn(), getChatServerEtag: vi.fn() }))
vi.mock(import('../storage/chatWorkingCopy'), () => ({ markChatWorkingCopyDirty: vi.fn() }))
vi.mock(import('./modules'), () => ({ getModuleLorebooks: () => [] }))
vi.mock('src/ts/id', () => ({ createEntityId: () => 'entity-id' }))
vi.mock(import('../parser/cbsParser'), () => ({ chatCbsParser: () => mocks.cbsParser }))
vi.mock(import('../tokenizer'), () => ({ tokenize: mocks.tokenize }))

import { addLorebook, loadLoreBookV3Prompt } from './lorebook.svelte'

const lore = (overrides: Partial<loreBook>): loreBook => ({
  key: '',
  secondkey: '',
  insertorder: 100,
  comment: '',
  content: '',
  mode: 'normal',
  alwaysActive: false,
  selective: false,
  ...overrides,
})

const makeCharacter = (globalLore: loreBook[], tokenBudget = 100): character =>
  ({
    globalLore,
    chats: [],
    loreSettings: { scanDepth: 10, tokenBudget, recursiveScanning: false },
  }) as character

const makeChat = (message: Message[] = [], localLore: loreBook[] = []): Chat => ({ message, localLore }) as Chat

it('adds a keyed folder and keeps entry labels specific to the destination', () => {
  const entries: loreBook[] = []
  addLorebook(entries, 'folder')
  addLorebook(entries)
  addLorebook(entries, 'normal', 'New Lore')
  expect(entries).toMatchObject([
    { mode: 'folder', key: '\uf000folder:entity-id', comment: 'New Folder' },
    { mode: 'normal', key: '', comment: 'New Lore 2' },
    { mode: 'normal', key: '', comment: 'New Lore' },
  ])
})

describe('lorebook prompt regressions', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.cbsParser.mockImplementation((content: string) => content)
    mocks.tokenize.mockImplementation(async (content: string) => content.length)
    mocks.getChatVar.mockReturnValue(undefined)
  })

  it('omits always-active folders and records keyword matches only for matched entries', async () => {
    const character = makeCharacter([
      lore({ comment: 'folder', content: 'folder body', mode: 'folder', alwaysActive: true }),
      lore({ comment: 'literal', content: 'literal body', alwaysActive: true }),
      lore({ comment: 'forced', key: 'not present', content: '@@activate\nforced body' }),
      lore({ comment: 'matched', key: 'needle', content: 'matched body' }),
    ])
    const chat = makeChat([
      { role: 'user', data: 'needle', kind: 'imageGeneration' },
      { role: 'user', data: 'needle' },
    ])
    const result = await loadLoreBookV3Prompt({
      character,
      chat,
      includeModuleLorebooks: false,
      updateActivationState: false,
    })
    expect(result.actives.map(({ source }) => source).sort()).toEqual(['forced', 'literal', 'matched'])
    expect(result.actives).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ source: 'literal', matches: [] }),
        expect.objectContaining({ source: 'forced', matches: [] }),
        expect.objectContaining({
          source: 'matched',
          matches: [{ keyword: 'needle', source: 'message 1' }],
        }),
      ]),
    )
  })

  it.each([
    { scanDepth: 5, matched: ['first', 'last'] },
    { scanDepth: 3, matched: ['last'] },
    { scanDepth: 0, matched: [] },
  ])('scans the latest $scanDepth of four messages', async ({ scanDepth, matched }) => {
    const character = makeCharacter([
      lore({ comment: 'first', key: 'one', content: 'first body' }),
      lore({ comment: 'last', key: 'four', content: 'last body' }),
    ])
    character.loreSettings.scanDepth = scanDepth
    const chat = makeChat(['one', 'two', 'three', 'four'].map(data => ({ role: 'user', data })))
    const result = await loadLoreBookV3Prompt({
      character,
      chat,
      includeModuleLorebooks: false,
      updateActivationState: false,
    })
    expect(result.actives.map(({ source }) => source).sort()).toEqual(matched)
  })
})
