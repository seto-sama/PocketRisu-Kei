// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import { runHotkeyAction } from 'src/ts/hotkey'
import { forageStorage } from 'src/ts/storage/client'
import { applyDatabaseDefaults } from 'src/ts/storage/databaseDefaults'
import type { Database, Message } from 'src/ts/storage/database.svelte'
import { DBState, overlayState, selectCharacter } from 'src/ts/stores.svelte'
import CommandPalette from './CommandPalette.svelte'

const shell = { chatCovered: false, openGrid: vi.fn(), openDrive: vi.fn(), onNavigate: vi.fn() }
let component: ReturnType<typeof mount>

beforeEach(async () => {
  vi.restoreAllMocks()
  vi.spyOn(forageStorage, 'searchMessages').mockResolvedValue({ hits: [], more: false })
  const chats = [{ id: 'room', name: 'Room', message: [], note: '', localLore: [] }]
  const db = { characters: [{ chaId: 'hero', name: 'Hero', chats }] } as unknown as Database
  applyDatabaseDefaults(db)
  DBState.db = db
  selectCharacter(-1)
  component = mount(CommandPalette, { target: document.body, props: shell })
  overlayState.commandPalette = 'all'
  await tick()
})

afterEach(async () => {
  overlayState.commandPalette = null
  await unmount(component)
  document.body.replaceChildren()
})

const input = () => document.querySelector<HTMLInputElement>('input')!
const highlighted = () => document.querySelector('[role="option"][data-selected]')?.textContent

async function fill(field: HTMLInputElement, text: string) {
  field.value = text
  field.dispatchEvent(new Event('input', { bubbles: true }))
  await tick()
}
const type = (text: string) => fill(input(), text)

it('runs the best match on Enter after closing', async () => {
  await type('server dr')
  await vi.waitFor(() => expect(highlighted()).toContain('Server Drive'))
  input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  await vi.waitFor(() => expect(shell.openDrive).toHaveBeenCalledOnce())
  expect(overlayState.commandPalette).toBeNull()
})

it('customizes its background without leaving the palette', async () => {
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
const options = () => [...document.querySelectorAll('[role="option"]')].map(option => option.textContent ?? '')

const clips = ['Amber', 'Silver'].map((text, i) => ({ id: String(i), text, createdAt: Date.now(), pinned: false }))

async function openHistory() {
  vi.spyOn(forageStorage, 'fetchKeiClipboard').mockResolvedValue({ entries: clips })
  const command = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(item =>
    item.textContent?.includes('Keiboard'),
  )!
  command.click()
  await vi.waitFor(() => expect(options()[0]).toContain('Amber'))
}

it('searches clipboard history in place and pastes into the original selection', async () => {
  overlayState.commandPalette = null
  await tick()
  const field = document.createElement('textarea')
  document.body.appendChild(field)
  field.value = 'one two three'
  field.focus()
  field.setSelectionRange(4, 7)
  document.execCommand = vi.fn(() => false)
  overlayState.commandPalette = 'all'
  await tick()
  await openHistory()
  expect(document.activeElement).toBe(input())
  expect(runHotkeyAction('keiClipboard', input())).toBe(true)
  await tick()
  expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1)
  await type('silv')
  expect(options()).toHaveLength(1)
  input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  await vi.waitFor(() => expect(field.value).toBe('one Silver three'))
  expect(document.activeElement).toBe(field)
})

it('returns from history with Backspace and copies a choice to Keiboard without a paste target', async () => {
  const copy = vi.spyOn(forageStorage, 'addKeiClipboardEntry').mockResolvedValue({ entries: [...clips].reverse() })
  await openHistory()
  input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true }))
  await tick()
  expect(document.activeElement).toBe(input())
  expect(copy).not.toHaveBeenCalled()
  await openHistory()
  document.querySelectorAll<HTMLElement>('[role="option"]')[1].click()
  await vi.waitFor(() => expect(copy).toHaveBeenCalledWith('Silver', expect.any(Boolean)))
  expect(overlayState.commandPalette).toBeNull()
})

it('previews matching messages and opens the full list on request', async () => {
  const search = vi
    .spyOn(forageStorage, 'searchMessages')
    .mockResolvedValue({ hits: Array.from({ length: 8 }, (_, index) => hit(index)), more: true })
  await type('lantern')
  await vi.waitFor(() => expect(options()).toHaveLength(6))
  expect(highlighted()).toContain('number 0')
  const all = [...document.querySelectorAll<HTMLElement>('[role="option"]')].at(-1)!
  all.click()
  await vi.waitFor(() => expect(options()).toHaveLength(8))
  expect(input().value).toBe('lantern')
  expect(document.body.textContent).toContain('Some matches are not shown')
  expect(search).toHaveBeenCalledOnce()
  await type('harbor')
  expect(options()).toEqual([])
})

it('cancels a search the user has typed past and reports a failed one', async () => {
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
  const message = ['Rose waves. Rose, Rose, Rose!', 'Rose waits.'].map((data, index) => ({
    chatId: `m${index}`,
    role: 'char',
    data,
  }))
  DBState.db.characters[0].chats[0].message = message as Message[]
  selectCharacter(0)
  await type('find and replace')
  document.querySelector<HTMLElement>('[role="option"]')!.click()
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
