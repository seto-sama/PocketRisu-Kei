// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { tick } from 'svelte'
import { cleanupMounted, mountTest } from 'src/lib/__testMount'
import type { ClipboardTarget } from 'src/ts/gui/inputHandlers'
import { keiClipboard } from 'src/ts/clipboard/keiClipboard.svelte'
import { runHotkeyAction } from 'src/ts/hotkey'
import { forageStorage } from 'src/ts/storage/client'
import { applyDatabaseDefaults } from 'src/ts/storage/databaseDefaults'
import type { Database, Message } from 'src/ts/storage/database.svelte'
import { DBState, openCommandPalette, overlayState, selectCharacter } from 'src/ts/stores.svelte'
import CommandPalette from './CommandPalette.svelte'

const shell = { chatCovered: false, openGrid: vi.fn(), openDrive: vi.fn(), onNavigate: vi.fn() }

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(forageStorage, 'fetchKeiClipboard').mockResolvedValue({ entries: clips })
  vi.spyOn(forageStorage, 'searchMessages').mockResolvedValue({ hits: [], more: false })
  const chats = [{ id: 'room', name: 'Room', message: [], note: '', localLore: [] }]
  const db = { characters: [{ chaId: 'hero', name: 'Hero', chats }] } as unknown as Database
  applyDatabaseDefaults(db)
  DBState.db = db
  selectCharacter(-1)
  mountTest(CommandPalette, { target: document.body, props: shell })
})

afterEach(async () => {
  overlayState.commandPalette = null
  keiClipboard.entries = []
  await cleanupMounted()
})

function open(scope: 'all' | 'clipboard' = 'all', target?: ClipboardTarget) {
  openCommandPalette({ scope }, target)
  return tick()
}

const input = () => document.querySelector<HTMLInputElement>('input')!
const highlighted = () => document.querySelector('[role="option"][data-selected]')?.textContent

async function fill(field: HTMLInputElement, text: string) {
  field.value = text
  field.dispatchEvent(new Event('input', { bubbles: true }))
  await tick()
}
const type = (text: string) => fill(input(), text)

it('runs the best match on Enter after closing', async () => {
  await open()
  await type('server dr')
  await expect.poll(highlighted).toContain('Server Drive')
  await press('Enter')
  await vi.waitFor(() => expect(shell.openDrive).toHaveBeenCalledOnce())
  expect(overlayState.commandPalette).toBeNull()
})

it('customizes its background without leaving the palette', async () => {
  await open()
  const button = [...document.querySelectorAll('button')].find(item => item.textContent?.includes('Customize'))!
  button.click()
  await tick()
  const ids = [...document.querySelectorAll('[data-setting-id]')].map(item => item.getAttribute('data-setting-id'))
  expect(ids).toContain('display.commandPalette.backdropBlur')
  expect(ids).not.toContain('display.commandPalette.backgroundBlur')
  DBState.db.commandPalette.background = 'assets/palette.png'
  await tick()
  expect(document.querySelector('[data-setting-id="display.commandPalette.backgroundBlur"]')).not.toBeNull()
})

const hit = (index: number) => ({
  characterId: 'hero',
  chatId: 'room',
  messageId: `message-${index}`,
  before: 'the ',
  match: 'lantern',
  after: ` number ${index}`,
})
const options = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')]
const option = (label: string) => options().find(item => item.textContent?.includes(label))

const clips = ['Amber', 'Silver'].map((text, i) => ({ id: String(i), text, createdAt: Date.now(), pinned: false }))

async function press(key: string, init: KeyboardEventInit = {}) {
  input().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }))
  await tick()
}

it('keeps the opening target through settings search and back to the palette', async () => {
  const paste = vi.fn()
  await open('all', paste)
  const dialog = document.querySelector('[role="dialog"]')
  option('Search settings')!.click()
  await tick()
  expect(input().placeholder).toBe('Search settings...')
  await type('regenerate')
  expect(options().length).toBeGreaterThan(0)
  await type('')
  await press('Backspace')
  expect(document.querySelector('[role="dialog"]')).toBe(dialog)
  option('Keiboard')!.click()
  await waitForHistory()
  options()[1].dispatchEvent(new PointerEvent('pointermove', { bubbles: true }))
  await press('Enter')
  await vi.waitFor(() => expect(paste).toHaveBeenCalledExactlyOnceWith('Amber'))
})

const waitForHistory = () => expect.poll(() => option('Amber')).toBeDefined()

async function openHistoryDirectly() {
  const paste = vi.fn()
  await open('clipboard', paste)
  await waitForHistory()
  return paste
}

it('removes the highlighted entry with Shift+Delete and keeps a pasteable highlight', async () => {
  vi.spyOn(forageStorage, 'deleteKeiClipboardEntry').mockResolvedValue({ entries: clips.slice(1) })
  const paste = await openHistoryDirectly()
  await press('ArrowDown')
  await press('Delete', { shiftKey: true })
  expect(options()).toHaveLength(1)
  await press('Enter')
  await vi.waitFor(() => expect(paste).toHaveBeenCalledWith('Silver'))
})

it('resolves a direct paste request on cancellation after returning to commands', async () => {
  const paste = await openHistoryDirectly()
  await press('Backspace')
  expect(option('Keiboard')).toBeDefined()
  runHotkeyAction('quickMenu', input())
  await vi.waitFor(() => expect(paste).toHaveBeenCalledExactlyOnceWith(null))
})

it('searches clipboard history in place and pastes into the original selection', async () => {
  const field = document.body.appendChild(document.createElement('textarea'))
  field.value = 'one two three'
  field.focus()
  field.setSelectionRange(4, 7)
  document.execCommand = vi.fn(() => false)
  await open()
  expect(runHotkeyAction('keiClipboard', input())).toBe(true)
  await waitForHistory()
  expect(document.activeElement).toBe(input())
  expect(runHotkeyAction('keiClipboard', input())).toBe(true)
  await tick()
  expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1)
  await type('silv')
  expect(options()).toHaveLength(1)
  await press('Enter')
  await expect.poll(() => field.value).toBe('one Silver three')
  expect(document.activeElement).toBe(field)
})

it('copies a choice to Keiboard without a paste target', async () => {
  await open()
  const copy = vi.spyOn(forageStorage, 'addKeiClipboardEntry').mockResolvedValue({ entries: [...clips].reverse() })
  option('Keiboard')!.click()
  await waitForHistory()
  options()[1].click()
  await vi.waitFor(() => expect(copy).toHaveBeenCalledWith('Silver', expect.any(Boolean)))
  expect(overlayState.commandPalette).toBeNull()
})

it('previews matching messages and opens the full list on request', async () => {
  await open()
  const search = vi
    .spyOn(forageStorage, 'searchMessages')
    .mockResolvedValue({ hits: Array.from({ length: 8 }, (_, index) => hit(index)), more: true })
  await type('lantern')
  await expect.poll(options).toHaveLength(6)
  expect(highlighted()).toContain('number 0')
  options().at(-1)!.click()
  await expect.poll(options).toHaveLength(8)
  expect(input().value).toBe('lantern')
  expect(document.body.textContent).toContain('Some matches are not shown')
  expect(search).toHaveBeenCalledOnce()
  await type('harbor')
  expect(options()).toEqual([])
})

it('cancels a search the user has typed past and reports a failed one', async () => {
  await open()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const search = vi
    .mocked(forageStorage.searchMessages)
    .mockImplementationOnce(() => new Promise(() => {}))
    .mockRejectedValueOnce(new Error('offline'))
  await type('la')
  await vi.waitFor(() => expect(search).toHaveBeenCalledOnce())
  await type('lant')
  expect(search.mock.calls[0][1].aborted).toBe(true)
  await vi.waitFor(() => expect(document.body.textContent).toContain('Message search failed'))
})

it('previews replacements in the open chat and applies only the checked messages', async () => {
  await open()
  const message = ['Rose waves. Rose, Rose, Rose!', 'Rose waits.'].map((data, index) => ({
    chatId: `m${index}`,
    role: 'char',
    data,
  }))
  DBState.db.characters[0].chats[0].message = message as Message[]
  selectCharacter(0)
  await type('find and replace')
  options()[0].click()
  await vi.waitFor(() => expect(document.querySelectorAll('input')).toHaveLength(2))
  const [find, replacement] = document.querySelectorAll('input')
  expect(document.activeElement).toBe(find)
  await fill(find, 'Rose')
  await fill(replacement, 'Lily')
  const rows = [...document.querySelectorAll('label')]
  expect(rows.map(row => row.querySelector('ins')?.textContent.trim())).toEqual(['Lily', 'Lily'])
  rows[0].querySelector('button')!.click()
  expect(rows[1].querySelectorAll('del')).toHaveLength(3)
  const more = [...rows[1].parentElement!.querySelectorAll('button')].find(button =>
    button.textContent?.includes('(1)'),
  )!
  more.click()
  await tick()
  expect(rows[1].querySelectorAll('del')).toHaveLength(4)
  const apply = [...document.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Replace')!
  apply.click()
  await vi.waitFor(() => expect(overlayState.commandPalette).toBeNull())
  const messages = DBState.db.characters[0].chats[0].message
  expect(messages.map(({ data }) => data)).toEqual(['Lily waves. Lily, Lily, Lily!', 'Rose waits.'])
})

it('lists swipes from the current one and finds others by number, original or translation', async () => {
  const select = vi.fn()
  const plain = (text: string) => ({ text, preview: text })
  const originals = Array.from({ length: 12 }, (_, index) => plain(`Take ${index === 2 ? '7 lantern' : 'harbor'}`))
  const translations = originals.map((_, index) => (index === 2 ? plain('등불') : null))
  openCommandPalette({ scope: 'swipes', swipes: { originals, translations, current: 4, select } })
  await tick()
  expect(options()).toHaveLength(12)
  expect(options()[2].textContent).toContain('등불')
  await expect.poll(highlighted).toContain('#5')
  await type('7')
  expect(options().map(item => item.textContent?.match(/#\d+/)?.[0])).toEqual(['#7', '#3'])
  await type('등불')
  expect(options()).toHaveLength(1)
  await type('LANTERN')
  expect(options()).toHaveLength(1)
  await press('Enter')
  await vi.waitFor(() => expect(select).toHaveBeenCalledExactlyOnceWith(2))
  expect(forageStorage.searchMessages).not.toHaveBeenCalled()
})
