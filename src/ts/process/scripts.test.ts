// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import type { character, Database, Message } from '../storage/database.svelte'

const mocks = vi.hoisted(() => ({
  db: {} as Database,
  cbsValue: '',
  currentChat: null as unknown,
  luaListening: false,
}))

vi.mock(import('../storage/database.svelte'), () => ({
  getDatabase: () => mocks.db,
  getCurrentCharacter: () => null as unknown as character,
  getCurrentChat: () => mocks.currentChat as never,
}))
vi.mock(import('../stores.svelte'), async importOriginal => ({ ...(await importOriginal()), selIdState: { selId: 0 } }))
vi.mock(import('../globalApi.svelte'), () => ({ downloadFile: vi.fn() }) as never)
vi.mock(
  import('../parser/cbsParser'),
  () =>
    ({
      risuChatParser: (text: string) =>
        text.replaceAll('{{value}}', mocks.cbsValue).replaceAll('{{outer}}', '{{value}}'),
    }) as never,
)
vi.mock(import('./modules'), () => ({ getModuleRegexScripts: () => [], getModuleTriggers: () => [] }) as never)
vi.mock(
  import('./scriptings'),
  () =>
    ({
      runLuaEditTrigger: async (_char: unknown, _mode: string, data: string) =>
        mocks.luaListening ? `${data} (lua)` : data,
    }) as never,
)
vi.mock(import('./triggers'), () => ({ runTrigger: vi.fn() }) as never)

import { invalidateChatRoom, invalidateDisplay } from '../stores.svelte'
import { applyRegexScripts } from './regexScriptCore'
import { previewOutputScripts, processScriptFull } from './scripts'

describe('applyRegexScripts', () => {
  it('skips unchanged text and caps recursive replacements', () => {
    const script = { comment: '', type: 'editdisplay' as const, in: 'seed' }
    const scripts = [
      { ...script, in: 'absent', out: 'unused' },
      { ...script, out: '$&' },
      { ...script, out: '{{loop}}' },
    ]
    const result = applyRegexScripts('seed', scripts, 'editdisplay', {
      chatID: -1,
      parse: text => text + '!',
      getTarget: () => undefined,
      onError: error => {
        throw error
      },
    })
    expect(result).toBe('{{loop}}!!!!!')
  })
})

describe('previewOutputScripts', () => {
  it('writes injected output to the active swipe only after preview', async () => {
    const streaming: Message = {
      role: 'char',
      data: 'draft',
      swipes: ['previous', 'draft'],
      swipeId: 1,
    }
    const char = {
      chaId: 'character-1',
      chatPage: 0,
      chats: [{ message: [streaming] }],
      customscript: [{ type: 'editoutput', in: 'secret', out: '@@inject', flag: 'g', ableFlag: true }],
    } as unknown as character
    mocks.db = { presetRegex: [], characters: [char] } as unknown as Database
    const preview = await previewOutputScripts(char, 'draft secret', 0)
    expect(preview).toBe('draft ')
    expect(streaming).toMatchObject({ data: 'draft', swipes: ['previous', 'draft'] })
    await processScriptFull(char, 'draft secret', 'editoutput', 0)
    expect(streaming).toMatchObject({ data: 'draft secret', swipes: ['previous', 'draft secret'] })
  })
})

describe('processScriptFull', () => {
  it.each([
    ['{{outer}}', 'seed', '@@move_top {{outer}}', 'done'],
    ['seed', 'seed', '@@move_top {{outer}}', 'done\n'],
    ['{{ou-seed-ter}}', '-seed-', '@@inject', 'done'],
  ])('resolves nested CBS in %s with %s and %s', async (text, input, out, expected) => {
    mocks.cbsValue = 'done'
    const char = {
      chatPage: 0,
      chats: [{ message: [{ role: 'char', data: text }] }],
      customscript: [{ type: 'editdisplay', in: input, out }],
    } as unknown as character
    mocks.db = { characters: [char] } as Database
    expect((await processScriptFull(char, text, 'editdisplay', 0)).data).toBe(expected)
  })

  it.each([{ out: '@@inject' }, { out: '', flag: 'g<inject>', ableFlag: true }])(
    'removes matches only from the display for %o',
    async options => {
      const message = { role: 'char', data: 'source', swipes: ['source', 'alternative'], swipeId: 0 }
      const char = {
        chatPage: 0,
        chats: [{ message: [message] }],
        customscript: [{ type: 'editdisplay', in: 'hidden ', ...options }],
      } as unknown as character
      mocks.db = { characters: [char] } as Database
      expect((await processScriptFull(char, 'hidden text', 'editdisplay', 0)).data).toBe('text')
      expect(message).toMatchObject({ data: 'source', swipes: ['source', 'alternative'] })
    },
  )

  it('uses the current pattern for combined CBS flags', async () => {
    const char = {
      customscript: [{ type: 'editoutput', in: '{{value}}', out: 'x', flag: 'g<cbs,order 2>', ableFlag: true }],
    } as character
    mocks.db = { presetRegex: [], characters: [char] } as unknown as Database
    mocks.cbsValue = 'red'
    expect((await processScriptFull(char, 'red blue', 'editoutput')).data).toBe('x blue')
    mocks.cbsValue = 'blue'
    expect((await processScriptFull(char, 'red blue', 'editoutput')).data).toBe('red x')
  })

  it('reuses regex output until a display or chat-room invalidation', async () => {
    const char = {
      chaId: 'character-1',
      chatPage: 0,
      chats: [{ message: [] }],
      customscript: [{ type: 'editoutput', in: 'name', out: '{{value}}', flag: 'g', ableFlag: true }],
    } as unknown as character
    mocks.db = { presetRegex: [], characters: [char] } as unknown as Database
    const run = async () => (await processScriptFull(char, 'name', 'editoutput')).data
    mocks.cbsValue = 'first'
    expect(await run()).toBe('first')
    mocks.cbsValue = 'second'
    expect(await run()).toBe('first')
    invalidateDisplay()
    expect(await run()).toBe('second')
    mocks.cbsValue = 'third'
    invalidateChatRoom()
    expect(await run()).toBe('third')
  })
})

describe('display Lua', () => {
  it('waits until the current chat has loaded', async () => {
    const char = { chaId: 'character-1', chats: [], customscript: [] } as unknown as character
    mocks.db = { presetRegex: [], characters: [char] } as unknown as Database
    mocks.luaListening = true
    const run = async () => (await processScriptFull(char, 'body', 'editdisplay', 3)).data
    mocks.currentChat = { message: [], _placeholder: true }
    expect(await run()).toBe('body')
    mocks.currentChat = { message: [] }
    expect(await run()).toBe('body (lua)')
  })
})
