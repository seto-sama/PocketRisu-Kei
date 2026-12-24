// @vitest-environment node
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDelta } from '../shared/guardedDelta.mjs'
import { createAppDataStore } from './appDataStore.js'
import { searchMessages } from './messageSearch.js'
import { openDatabase } from './sqlite.js'

let sqlite: DatabaseSync
afterEach(() => sqlite.close())

const chat = (id: string, texts: string[]) => ({
  id,
  name: id,
  message: texts.map((data, index) => ({ chatId: `${id}-${index}`, role: 'char', data })),
})

function createStore(characters: object[]) {
  sqlite = openDatabase(':memory:')
  const store = createAppDataStore(sqlite)
  store.replaceFromProjection({ characters })
  return store
}

type Store = ReturnType<typeof createStore>

const searchStore = (store: Store, query: string, options?: object) =>
  searchMessages(store, store.exportFolderProjection().characters, query, options)

const search = (query: string, characters: object[]) => searchStore(createStore(characters), query)

const ids = (result: { hits: { messageId: string }[] }) => result.hits.map(hit => hit.messageId)

describe('message search', () => {
  it('lists recently active chats and newer messages first', async () => {
    const store = createStore([
      { chaId: 'a', name: 'A', lastInteraction: 1, chats: [chat('first', ['등대 하나', '산', '등대 둘'])] },
      { chaId: 'b', name: 'B', lastInteraction: 2, chats: [chat('second', ['먼 등대'])] },
    ])
    expect(ids(await searchStore(store, '등대'))).toEqual(['second-0', 'first-2', 'first-0'])

    const { chat: before } = store.getChatState('a', 'first')!
    const reply = { chatId: 'reply', role: 'char', data: '새 답변' }
    store.commitChatDelta('a', 'first', createDelta(before, { ...before, message: [...before.message, reply] }))
    expect(ids(await searchStore(store, '등대'))).toEqual(['first-2', 'first-0', 'second-0'])
  })

  it('finds a match far back in a long chat', async () => {
    const texts = Array.from({ length: 450 }, (_, index) => (index === 3 ? 'harbor' : 'sea'))
    expect(ids(await search('harbor', [{ chaId: 'a', name: 'A', chats: [chat('long', texts)] }]))).toEqual(['long-3'])
  })

  it('ignores letter case, message metadata and trashed characters', async () => {
    const result = await search('harbor', [
      { chaId: 'a', name: 'Harbor', chats: [chat('one', ['The HARBOR', 'nothing'])] },
      { chaId: 'b', name: 'B', trashTime: 1, chats: [chat('two', ['harbor'])] },
    ])
    expect(ids(result)).toEqual(['one-0'])
    expect(result.hits[0]).toMatchObject({
      characterId: 'a',
      chatId: 'one',
      before: 'The ',
      match: 'HARBOR',
      after: '',
    })
  })

  it('treats the query as plain text and cuts a one-line excerpt around it', async () => {
    const result = await search('a.b', [
      { chaId: 'a', name: 'A', chats: [chat('one', ['axb', `${'x'.repeat(60)}\n\na.b\n${'y'.repeat(200)}`])] },
    ])
    expect(result.hits).toMatchObject([
      { before: expect.stringMatching(/^…x+ $/), match: 'a.b', after: expect.stringMatching(/^ y+$/) },
    ])
  })

  it('keeps one chat from filling the results', async () => {
    const result = await search('wave', [
      {
        chaId: 'a',
        name: 'A',
        chats: [chat('long', Array(30).fill('wave')), chat('short', ['wave'])],
      },
    ])
    expect(ids(result).filter(id => id.startsWith('long'))).toHaveLength(10)
    expect(ids(result)).toContain('short-0')
    expect(result.more).toBe(true)
  })

  it('stops within a long chat once the request is gone', async () => {
    const store = createStore([{ chaId: 'a', name: 'A', chats: [chat('long', Array(1000).fill('sea'))] }])
    const read = vi.spyOn(store, 'readMessageRange')
    await searchStore(store, 'harbor', { isCancelled: () => true })
    expect(read.mock.results.flatMap(({ value }) => value).length).toBeLessThan(1000)
  })

  describe('with cached translations', () => {
    function searchTranslated(
      query: string,
      texts: string[],
      translations: Record<string, string>,
      exactTranslations = false,
    ) {
      const rows = Object.entries(translations).map(([key, value], index) => ({
        key: String(index),
        value: Buffer.from(JSON.stringify({ key, value })),
      }))
      const kvPage = () => rows
      return searchStore(createStore([{ chaId: 'a', name: 'A', chats: [chat('one', texts)] }]), query, {
        kvPage,
        exactTranslations,
      })
    }

    it('finds a message by the wording of its translation', async () => {
      const result = await searchTranslated(
        '등대',
        ['An old lighthouse stood there.', 'The sea was calm that night.'],
        {
          'An old lighthouse stood there.': '오래된 등대가 서 있었다.',
          'The sea was calm that night.': '그날 밤 바다는 잔잔했다.',
        },
      )
      expect(result.hits).toMatchObject([
        { messageId: 'one-0', before: '오래된 ', match: '등대', after: '가 서 있었다.' },
      ])
    })

    it.each([
      ['had its macros replaced', '*Sam walked along the shore.* "Is that the lighthouse?" she asked them quietly.'],
      [
        'was rendered to HTML',
        '<p><em>Sam walked along the shore.</em> <mark>“Is that the lighthouse?”</mark> she asked them quietly.</p>',
      ],
    ])('recognizes a source that %s', async (_, source) => {
      const text = '*{{user}} walked along the shore.* "Is that the lighthouse?" she asked them quietly.'
      const result = await searchTranslated('등대', ['Nothing else happened here.', text], {
        [source]: '<p class="등대">저게 등대야?</p>',
      })
      expect(result.hits).toMatchObject([{ messageId: 'one-1', match: '등대', after: '야? ' }])
    })

    it.each([
      ['a short message with markup', '<b>はい。</b> {{inlay::a}}', '<b>はい。</b>'],
      [
        'formatting inside unspaced text',
        '彼女は遠くの灯台を静かに見上げた。',
        '<p>彼女は遠くの<b>灯台</b>を静かに見上げた。</p>',
      ],
      ['untranslated elements', 'Yes. <i translate="no">HP 10</i>', 'Yes. <x-notrans n="0"></x-notrans>'],
    ])('matches the whole wording across %s', async (_, text, source) => {
      expect(ids(await searchTranslated('등대', [text], { [source]: '등대' }, true))).toEqual(['one-0'])
    })

    it('ignores a source that only partly matches when hidden messages must not show through', async () => {
      const text = 'The weather is clear and warm today. He went home.'
      const translations = { 'The weather is clear and warm today. Code 12.': '맑다. 등대 12.' }
      expect(ids(await searchTranslated('등대', [text], translations))).toEqual(['one-0'])
      expect(ids(await searchTranslated('등대', [text], translations, true))).toEqual([])
    })

    it('picks the closest source when many repeat the same line', async () => {
      const line = 'Weather is clear and warm in the harbor town'
      const texts = Array.from(
        { length: 30 },
        (_, index) => `{{user}}: ${line}. Counted ${'boats '.repeat(index + 3)}.`,
      )
      const translations = Object.fromEntries(
        texts.map((text, index) => [text.replace('{{user}}', 'Sam'), `등대 ${index}.`]),
      )
      const { hits } = await searchTranslated('등대', texts, translations)
      expect(hits).toHaveLength(10)
      for (const { messageId, after } of hits) expect(`one-${after.slice(1, -1)}`).toBe(messageId)
    })

    it('does not confuse short messages or ones that share a single line', async () => {
      const status = 'Weather is clear and warm'
      const result = await searchTranslated('등대', ['Yes.', `${status}. He went home alone. The door was open.`], {
        'Yes. Go.': '등대로 가.',
        [`${status}. She climbed the old lighthouse.`]: '등대에 올랐다.',
      })
      expect(result.hits).toEqual([])
    })
  })
})
