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
    expect(labels(DBState.db.botPresets[0].name, 'switch')).toBeUndefined()
  })

  it('finds commands and settings by initial consonants or their English names', () => {
    changeLanguage('ko')
    onTestFinished(() => changeLanguage('en'))
    expect(labels('ㅅ ㅊㅌ', 'command')?.[0]).toBe(language.newChat)
    expect(labels('new chat', 'command')?.[0]).toBe(language.newChat)
    expect(labels('ㅌㅁ', 'setting')).toContain('테마')
  })

  it.each([true, false])('switches presets and personas with chat bindings enabled=%s', enabled => {
    const { db } = DBState
    const chat = db.characters[0].chats[0]
    db.showPresetInSidebar = db.showPersonaInSidebar = db.showModelInSidebar = enabled
    db.botPresets.push({ ...db.botPresets[0], id: 'prompt', name: 'Storyteller' })
    db.personas.push({ id: 'persona', name: 'Wanderer', icon: '', personaPrompt: '', note: 'forest' })
    db.modelPresets = [{ id: 'model', name: 'Swift' }] as Database['modelPresets']

    for (const query of ['Storyteller', 'forest', 'Swift']) {
      const group = groups(query).find(group => group.id === 'switch')
      group.entries[0].run()
    }
    if (enabled) {
      expect(chat).toMatchObject({
        bindedBotPreset: 'prompt',
        bindedPersona: 'persona',
        modelBinding: { main: 'model' },
      })
      expect(db.selectedPersona).toBe(0)
    } else {
      expect(chat.bindedBotPreset || chat.bindedPersona || chat.modelBinding).toBeFalsy()
      expect(db).toMatchObject({
        activePromptPresetId: 'prompt',
        username: 'Wanderer',
        defaultModelBinding: { main: 'model' },
      })
    }
  })

  it.each([
    { place: 'in a chat', settingsOpen: false, bindings: true, global: false },
    { place: 'in a chat without bindings', settingsOpen: false, bindings: false, global: true },
    { place: 'in settings over a chat', settingsOpen: true, bindings: true, global: true },
  ])('offers either bindings or global lists $place', ({ settingsOpen, bindings, global }) => {
    const { db } = DBState
    uiState.settingsOpen = settingsOpen
    db.showPresetInSidebar = db.showPersonaInSidebar = db.showModelInSidebar = bindings
    const binding = ['hotkey:modelSelect', 'hotkey:presets', 'hotkey:persona']
    const lists = ['open:modelPresets', 'open:promptPresets', 'open:personas']
    const [shown, hidden] = global ? [lists, binding] : [binding, lists]
    const ids = ['model', 'prompt', 'persona']
      .flatMap(query => groups(query))
      .flatMap(group => group.entries.map(entry => entry.id))
    expect(ids).toEqual(expect.arrayContaining(shown))
    expect(ids.filter(id => hidden.includes(id))).toEqual([])
  })

  it.each([true, false])('opens each auxiliary model slot with chat bindings enabled=%s', enabled => {
    DBState.db.showModelInSidebar = enabled
    const entries = groups('auxiliary model')
      .find(group => group.id === 'command')!
      .entries.filter(entry => entry.id.startsWith('model:'))
    const kind = enabled ? 'Binding' : 'Preset'
    expect(entries.map(entry => entry.label).sort()).toEqual(
      ['Default', 'Memory', 'Other', 'Translation'].map(slot => `Auxiliary Model ${kind} (${slot})`),
    )
    entries.find(entry => entry.id === 'model:memory')!.run!()
    expect(overlayState.modelPresetListOpen).toBe(true)
    expect(overlayState.modelPresetListTarget).toEqual({ slot: 'memory', global: !enabled })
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

  it('opens global lists without a leftover chat target', () => {
    overlayState.modelPresetListTarget = { slot: 'sub', global: false }
    overlayState.presetSelectCallback = vi.fn()
    uiState.settingsOpen = true
    groups('prompt')
      .flatMap(group => group.entries)
      .find(entry => entry.id === 'open:promptPresets')!.run!()
    expect(overlayState.presetListOpen).toBe(true)
    expect(overlayState.presetSelectCallback).toBeNull()
    groups('model')
      .flatMap(group => group.entries)
      .find(entry => entry.id === 'open:modelPresets')!.run!()
    expect(overlayState.modelPresetListTarget).toEqual({ slot: 'main', global: true })
  })
})
