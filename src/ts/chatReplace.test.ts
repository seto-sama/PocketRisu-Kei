// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { applyReplacement, messageSources, translationSources, type ReplaceSource } from './chatReplace'
import * as databaseSave from './storage/databaseSave.svelte'
import { forageStorage } from './storage/client'
import { applyDatabaseDefaults } from './storage/databaseDefaults'
import type { Database } from './storage/database.svelte'
import { DBState, selectCharacter } from './stores.svelte'
import { clearLLMCache, getLLMCache, setLLMCache } from './translator/translationCache'
import { canUndo, clearUndoHistory, undoLastAction } from './undo'

const stored = new Map<string, Uint8Array>()

function room() {
  const card = DBState.db.characters[0]
  return { db: DBState.db, card, chat: card.chats[0] }
}
const texts = () => room().chat.message.map(message => message.data)
const renamed = (sources: ReplaceSource[]) =>
  sources.map(source => ({ ...source, after: source.text.replaceAll('Rose', 'Lily') }))
const loadTranslations = () => translationSources(room(), new AbortController().signal, () => {})

beforeEach(async () => {
  vi.restoreAllMocks()
  stored.clear()
  vi.spyOn(databaseSave, 'requestImmediateSave').mockResolvedValue(undefined)
  vi.spyOn(forageStorage, 'clearTranslations').mockResolvedValue(undefined)
  vi.spyOn(forageStorage, 'setItem').mockImplementation(async (key, value) => void stored.set(key, value))
  vi.spyOn(forageStorage, 'getItems').mockImplementation(async keys =>
    keys.filter(key => stored.has(key)).map(key => ({ key, value: stored.get(key) })),
  )
  await clearLLMCache()
  clearUndoHistory()
  const message = (chatId: string, data: string, extra = {}) => ({ chatId, role: 'char', data, ...extra })
  const chats = [
    {
      id: 'room',
      name: 'Room',
      note: '',
      localLore: [],
      message: [
        message('a', 'Rose waves.', { swipes: ['Other', 'Rose waves.'], swipeId: 1 }),
        message('b', 'Rose waits.'),
        message('image', 'Rose', { kind: 'imageGeneration' }),
      ],
    },
  ]
  const db = { characters: [{ chaId: 'hero', name: 'Hero', chats }] } as unknown as Database
  applyDatabaseDefaults(db)
  Object.assign(db, { translator: 'ko', translatorType: 'llm', translateBeforeHTMLFormatting: true })
  DBState.db = db
  selectCharacter(0)
})

describe('replacing in messages', () => {
  it('changes the messages with their active swipe and undoes them together', async () => {
    await applyReplacement(room(), renamed(messageSources(room().chat)))
    expect(texts()).toEqual(['Lily waves.', 'Lily waits.', 'Rose'])
    expect(room().chat.message[0].swipes).toEqual(['Other', 'Lily waves.'])
    expect(await undoLastAction()).toBe(true)
    expect(texts()).toEqual(['Rose waves.', 'Rose waits.', 'Rose'])
    expect(canUndo()).toBe(false)
  })

  it('keeps translations of replaced messages without overwriting existing ones', async () => {
    await setLLMCache('Rose waves.', 'wave translation')
    await setLLMCache('Rose waits.', 'wait translation')
    await setLLMCache('Lily waits.', 'own translation')
    await applyReplacement(room(), renamed(messageSources(room().chat)))
    expect(await getLLMCache('Lily waves.')).toBe('wave translation')
    expect(await getLLMCache('Lily waits.')).toBe('own translation')
  })

  it('changes nothing when a message was edited after the preview', async () => {
    const edits = renamed(messageSources(room().chat))
    room().chat.message[1].data = 'Rose left.'
    await expect(applyReplacement(room(), edits)).rejects.toThrow()
    expect(texts()).toEqual(['Rose waves.', 'Rose left.', 'Rose'])
    expect(canUndo()).toBe(false)
  })
})

describe('replacing in translations', () => {
  beforeEach(async () => {
    await setLLMCache('Rose waves.', 'Rose A')
    await setLLMCache('Rose waits.', 'Rose B')
  })

  it('changes cached translations only and undoes them together', async () => {
    const sources = await loadTranslations()
    await applyReplacement(room(), renamed(sources))
    expect((await loadTranslations()).map(({ text }) => text)).toEqual(['Lily A', 'Lily B'])
    expect(texts()).toEqual(['Rose waves.', 'Rose waits.', 'Rose'])
    expect(await undoLastAction()).toBe(true)
    expect((await loadTranslations()).map(({ text }) => text)).toEqual(['Rose A', 'Rose B'])
  })

  it('lists a translation shared by several messages once', async () => {
    room().chat.message[1].data = 'Rose waves.'
    expect((await loadTranslations()).map(({ text }) => text)).toEqual(['Rose A'])
  })

  it('uses the displayed text for translation edits without saving it over the source', async () => {
    const { db, card, chat } = room()
    db.translateBeforeHTMLFormatting = false
    card.customscript = [
      { type: 'editdisplay', in: 'Rose', out: 'hidden Iris', comment: '' },
      { type: 'editdisplay', in: 'hidden ', out: '@@inject', comment: '' },
    ]
    await setLLMCache('Iris waves.', 'Rose A')
    const sources = await loadTranslations()
    await applyReplacement(room(), renamed(sources))
    expect(await getLLMCache('Iris waves.')).toBe('Lily A')
    expect(await getLLMCache('Rose waves.')).toBe('Rose A')
    expect(chat.message[0]).toMatchObject({ data: 'Rose waves.', swipes: ['Other', 'Rose waves.'] })
  })

  it('rejects an empty translation before saving any edits', async () => {
    const [first, second] = await loadTranslations()
    const edits = [
      { ...first, after: 'Lily A' },
      { ...second, after: ' ' },
    ]
    await expect(applyReplacement(room(), edits)).rejects.toThrow('#2')
    expect(await getLLMCache('Rose waves.')).toBe('Rose A')
  })

  it('changes nothing when a translation was redone after the preview', async () => {
    const edits = renamed(await loadTranslations())
    await setLLMCache('Rose waits.', 'Rose C')
    await expect(applyReplacement(room(), edits)).rejects.toThrow()
    expect(await getLLMCache('Rose waves.')).toBe('Rose A')
  })

  it('keeps entries saved before a failure undoable', async () => {
    const edits = renamed(await loadTranslations())
    vi.mocked(forageStorage.setItem).mockRejectedValueOnce(new Error('offline'))
    await expect(applyReplacement(room(), edits)).rejects.toThrow('offline')
    expect((await loadTranslations()).filter(({ text }) => text.startsWith('Lily'))).toHaveLength(1)
    await undoLastAction()
    expect((await loadTranslations()).map(({ text }) => text)).toEqual(['Rose A', 'Rose B'])
  })
})
