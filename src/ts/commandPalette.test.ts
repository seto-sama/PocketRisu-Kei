// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { changeLanguage, language } from 'src/lang'
import { messageGroups, paletteGroups } from './commandPalette'
import { getChatPage } from './storage/chatSelection.svelte'
import { applyDatabaseDefaults } from './storage/databaseDefaults'
import type { Database } from './storage/database.svelte'
import {
  additionalChatMenu,
  additionalFloatingActionButtons,
  additionalHamburgerMenu,
  additionalSettingsMenu,
  DBState,
  overlayState,
  selectCharacter,
  selIdState,
  uiState,
} from './stores.svelte'

const shell = { chatCovered: false, openGrid: vi.fn(), openDrive: vi.fn(), onNavigate: vi.fn() }

function character(id: string, name: string, lastInteraction: number, chats: string[], extra = {}) {
  return {
    chaId: id,
    name,
    lastInteraction,
    chatPage: 0,
    chats: chats.map((chat, index) => ({ id: `${id}-${index}`, name: chat, message: [], note: '', localLore: [] })),
    ...extra,
  }
}

function groups(query: string, scope: 'all' | 'settings' = 'all', field: HTMLElement | null = null) {
  return paletteGroups(query, scope, DBState.db, shell, field)
}

function labels(query: string, id: string) {
  return groups(query)
    .find(group => group.id === id)
    ?.entries.map(entry => entry.label)
}

beforeEach(() => {
  vi.clearAllMocks()
  const db = {
    characters: [
      character('a', 'Alpha', 1, ['First']),
      character('b', 'Bravo', 3, ['Harbor', 'Lighthouse']),
      character('c', 'Charlie', 2, ['Third']),
      character('d', 'Discarded', 9, ['Lighthouse copy'], { trashTime: 1 }),
    ],
  } as unknown as Database
  applyDatabaseDefaults(db)
  DBState.db = db
  selectCharacter(0)
  uiState.settingsOpen = false
  uiState.sideBarOpen = true
})

describe('command palette', () => {
  it('starts with other recent characters, newest first, then commands', () => {
    const initial = groups('')
    expect(initial.map(group => group.id)).toEqual(['recent', 'command'])
    expect(initial[0].entries.map(entry => entry.label)).toEqual(['Bravo', 'Charlie'])
  })

  it('finds chats by name outside the trash and opens the chosen one', () => {
    uiState.settingsOpen = true
    const [chat, ...others] = groups('lighthouse').find(group => group.id === 'chat')!.entries
    expect(others).toEqual([])
    chat.run!()
    expect(DBState.db.characters[selIdState.selId].chaId).toBe('b')
    expect(getChatPage(DBState.db.characters[selIdState.selId])).toBe(1)
    expect(uiState.settingsOpen).toBe(false)
    expect(shell.onNavigate).toHaveBeenCalledOnce()
  })

  it('puts the group holding the best match first', () => {
    expect(groups('bravo')[0].id).toBe('character')
    expect(groups('theme preset')[0].entries[0].label).toBe(language.themePresets)
  })

  it('ignores letters scattered over a long name', () => {
    expect(labels('lgt', 'chat')).toBeUndefined()
  })

  it('offers chat and text field commands only where they apply', () => {
    expect(labels('reroll', 'command')).toContain('Reroll')
    expect(labels('popup', 'command') ?? []).not.toContain('Popup Editor')
    const field = document.createElement('textarea')
    expect(groups('popup', 'all', field).flatMap(group => group.entries.map(entry => entry.label))).toContain(
      'Popup Editor',
    )
    shell.chatCovered = true
    expect(labels('reroll', 'command') ?? []).not.toContain('Reroll')
    shell.chatCovered = false
    selectCharacter(-1)
    DBState.db.keiClipboard = false
    expect(labels('  ', 'command')).toEqual(['Theme Presets', 'Character List', 'Settings'])
  })

  it('finds commands and settings by initial consonants or their English names', () => {
    changeLanguage('ko')
    onTestFinished(() => changeLanguage('en'))
    expect(labels('ㅅ ㅊㅌ', 'command')?.[0]).toBe(language.newChat)
    expect(labels('new chat', 'command')?.[0]).toBe(language.newChat)
    expect(labels('ㅌㅁ', 'setting')).toContain('테마')
  })

  it('previews four plugin commands across menus and searches all of them', () => {
    onTestFinished(() => {
      additionalChatMenu.length = 0
      additionalFloatingActionButtons.length = 0
      additionalHamburgerMenu.length = 0
      additionalSettingsMenu.length = 0
    })
    const menu = { id: 'tools', name: 'Tools', icon: '', iconType: 'none' as const, callback: vi.fn() }
    additionalHamburgerMenu.push(menu, { ...menu, id: 'brush', name: 'Brush' })
    additionalSettingsMenu.push(menu, { ...menu, id: 'ink', name: 'Ink' }, { ...menu, id: 'paper', name: 'Paper' })
    additionalChatMenu.push({ ...menu, id: 'pencil', name: 'Pencil' })
    additionalFloatingActionButtons.push({ ...menu, id: 'paint', name: 'Paint' })
    expect(labels('', 'plugin')).toEqual(['Tools', 'Brush', 'Tools', 'Ink'])
    expect(labels('paper', 'plugin')).toEqual(['Paper'])
    expect(labels('tools', 'plugin')).toEqual(['Tools', 'Tools'])
    expect(labels('pencil', 'plugin')).toEqual(['Pencil'])
    selectCharacter(-1)
    expect(labels('pencil', 'plugin')).toBeUndefined()
    expect(labels('paint', 'plugin')).toEqual(['Paint'])
  })

  it('drops message matches from rooms this client cannot open', () => {
    const hit = (characterId: string, chatId: string) => ({
      characterId,
      chatId,
      messageId: 'message',
      before: '',
      match: 'word',
      after: '',
    })
    const hits = [hit('b', 'b-1'), hit('d', 'd-0'), hit('b', 'gone'), hit('gone', 'b-1')]
    const [group] = messageGroups(hits, 'word', 'messages', DBState.db, shell)
    expect(group.entries.map(entry => [entry.label, entry.detail])).toEqual([['Bravo', 'Lighthouse']])
  })

  it('limits the settings scope to settings', () => {
    expect(groups('', 'settings')).toEqual([])
    const [settings, ...others] = groups('theme', 'settings')
    expect(others).toEqual([])
    expect(settings.id).toBe('setting')
    expect(settings.entries[0].label).toBe('Theme')
  })

  it('clears a leftover binding callback when opening the preset list', () => {
    overlayState.presetSelectCallback = vi.fn()
    groups('prompt')
      .flatMap(group => group.entries)
      .find(entry => entry.id === 'open:promptPresets')!.run!()
    expect(overlayState.presetListOpen).toBe(true)
    expect(overlayState.presetSelectCallback).toBeNull()
  })
})
