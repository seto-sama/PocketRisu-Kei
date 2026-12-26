// @vitest-environment happy-dom
import { beforeEach, expect, it } from 'vitest'
import { previewText, activeLorebook, assetChecker } from './runtimeTools'
import { readDocs } from './docs'
import { ToolError } from './toolError'
import { DBState, selectCharacter } from '../stores.svelte'
import { createBlankChar } from '../blankCharacter'
import { addLorebook } from '../process/lorebook.svelte'
import { getCurrentCharacter, getCurrentChat } from '../storage/database.svelte'

beforeEach(() => {
  DBState.db = { characters: [createBlankChar()], modules: [], enabledModules: [] } as typeof DBState.db
  selectCharacter(0)
})

it('dry-runs a regex script and the CBS in its output', () => {
  const card = getCurrentCharacter()
  expect(previewText(card, { text: 'see 12', find: '(\\d+)', replace: '[$1 {{upper::ok}}]', flags: '' })).toBe(
    'see [12 OK]',
  )
  expect(previewText(card, { text: '{{upper::plain}}', find: '', replace: '', flags: '' })).toBe('PLAIN')
  expect(() => previewText(card, { text: 'a', find: '(', replace: '', flags: '' })).toThrow()
})

it('isolates sample previews from live history even when CBS returns a number', () => {
  getCurrentChat().message = [{ role: 'char', data: '87321' }]
  const args = { text: '{{previouschatlog::0}} {{? 1 + 2}} ⟦V1⟧', find: '', replace: '', flags: '' }
  expect(previewText(getCurrentCharacter(), args)).toBe('87321 3 ⟦V1⟧')
  expect(previewText(null, args)).toBe('Out of range 3 ⟦V1⟧')
  expect(() => previewText(null, { ...args, find: '⟦V1⟧(' })).toThrow(ToolError)
})

it('previews lorebook matches without recording their activation', async () => {
  const chat = getCurrentChat()
  chat.message = [{ role: 'user', data: 'the castle gate' }]
  chat.scriptstate = {}
  addLorebook(chat.localLore, 'normal', 'Castle')
  Object.assign(chat.localLore[0], { key: 'castle', content: '@@keep_activate_after_match\nCastle text' })
  Object.assign(DBState.db, { loreBookToken: 1000, loreBookDepth: 5 })
  expect(await activeLorebook(getCurrentCharacter(), chat)).toMatchObject([{ source: 'Castle', matches: ['castle'] }])
  expect(chat.scriptstate).toEqual({})
})

it('documents CBS and Lua from the runtime registrations', () => {
  expect(readDocs('cbs', 'getvar')).toMatch(/^getvar/m)
  expect(readDocs('lua', '')).toContain('getChatVar')
  expect(() => readDocs('unknown', '')).toThrow()
})

it('resolves asset names the way the chat does', () => {
  DBState.db.assetMaxDifference = 2
  const owner = getCurrentCharacter()
  owner.additionalAssets = [['smile', 'a', 'png']]
  owner.emotionImages = [['angry', 'b']]
  const exists = assetChecker(DBState.db, owner, undefined)
  // Close misspellings resolve only against card assets; other sources need the exact name.
  expect([exists('SMILE'), exists('smlie'), exists('angry'), exists('angyr')]).toEqual([true, true, true, false])
})
