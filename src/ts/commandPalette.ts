import type { Component } from 'svelte'
import { computeCommandScore } from 'bits-ui'
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  BookmarkCheckIcon,
  BookOpenIcon,
  BotIcon,
  BrainIcon,
  CheckIcon,
  ClipboardIcon,
  CompassIcon,
  CrosshairIcon,
  DownloadIcon,
  EyeIcon,
  FileTextIcon,
  FolderDownIcon,
  FolderHeartIcon,
  HardDriveIcon,
  HomeIcon,
  LanguagesIcon,
  LayoutGridIcon,
  MaximizeIcon,
  MessageSquareIcon,
  MessageSquarePlusIcon,
  MessagesSquareIcon,
  PaintbrushIcon,
  PaletteIcon,
  PanelLeftIcon,
  PanelLeftOpenIcon,
  PencilIcon,
  RefreshCwIcon,
  ReplaceIcon,
  ScrollTextIcon,
  SearchIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  TextSearchIcon,
  TextCursorInputIcon,
  Trash2Icon,
  Undo2Icon,
  UploadIcon,
  UserIcon,
  UserPlusIcon,
} from '@lucide/svelte'
import { messageExcerpt } from '../../shared/messageExcerpt.mjs'
import { language } from 'src/lang'
import { languageEnglish } from 'src/lang/en'
import { hangulPattern } from './util/hangulSearch'
import { alertError, notifySuccess } from './alert.svelte'
import { bindPersonaToCurrentChat, bindPromptPresetToCurrentChat, selectModelPreset } from './chatBindings'
import { changeUserPersona } from './persona'
import { addCharacter } from './characterCreation'
import { exportAllChats, exportChat, importChat } from './characters'
import { navigateToChatMessage, navigateToStoredMessage } from './chatMessageNavigation'
import { keiClipboardEnabled } from './clipboard/keiClipboard.svelte'
import type { Hotkey } from './defaulthotkeys'
import { createNewChat } from './globalApi.svelte'
import { paletteScope, runHotkeyAction, visibleMessageAction } from './hotkey'
import type { ModelSlot } from './preset/types'
import { openSetting, searchSettings } from './setting/searchIndex'
import { getChatPage } from './storage/chatSelection.svelte'
import { changeToPreset, getCurrentChat, type Database, type character } from './storage/database.svelte'
import type { MessageExcerpt, MessageSearchHit } from './storage/nodeStorage'
import {
  additionalChatMenu,
  additionalFloatingActionButtons,
  additionalHamburgerMenu,
  additionalSettingsMenu,
  composerMenu,
  menuCommand,
  DynamicGUI,
  overlayState,
  selectCharacter,
  selIdState,
  uiState,
  type MenuDef,
} from './stores.svelte'
import type { SwipeText } from './swipeText'
import { escapeRegExp } from './textReplace'
import { canUndo } from './undo'

export type PaletteScope = 'all' | 'settings' | 'messages' | 'replace' | 'clipboard'
interface PaletteSwipes {
  originals: SwipeText[]
  translations: (SwipeText | null)[]
  current: number
  select: (index: number) => unknown
}
export type PalettePage =
  { scope: PaletteScope; query?: string } | { scope: 'swipes'; query?: undefined; swipes: PaletteSwipes }

interface PaletteEntryBase {
  id: string
  label: string
  alias?: string
  detail?: string
  filePicker?: boolean
  icon?: Component
  portrait?: string
  pluginIcon?: MenuDef
  hotkey?: Hotkey
  excerpt?: MessageExcerpt
}
export type PaletteEntry = PaletteEntryBase &
  ({ run: () => unknown; page?: undefined } | { page: PalettePage; run?: undefined })
interface PaletteGroup {
  id: string
  title: string
  entries: PaletteEntry[]
}
export interface PaletteShell {
  chatCovered: boolean
  openGrid: () => void
  openDrive: () => void
  onNavigate: () => void
}

const recentLimit = 4
const pluginPreviewLimit = 4
const groupLimit = 10
const messagePreviewLimit = 5
const minimumScore = 0.1

function leaveScreens(shell: PaletteShell) {
  shell.onNavigate()
  uiState.settingsOpen = false
  overlayState.realmOpen = false
  if (DynamicGUI.current) uiState.sideBarOpen = false
}

function chatEntry(card: character, chatIndex: number, shell: PaletteShell): PaletteEntry {
  const chat = card.chats[chatIndex]
  return {
    id: `chat:${card.chaId}:${chat.id}`,
    label: chat.name,
    detail: card.name,
    icon: MessageSquareIcon,
    run: () => {
      leaveScreens(shell)
      navigateToChatMessage({ characterId: card.chaId, chatIndex, messageIndex: null })
      uiState.chatDeselected = false
    },
  }
}

function characterEntry(card: character, shell: PaletteShell): PaletteEntry {
  const chat = chatEntry(card, getChatPage(card), shell)
  return { id: `character:${card.chaId}`, label: card.name, detail: chat.label, portrait: card.image, run: chat.run }
}

function commandEntries(
  db: Database,
  shell: PaletteShell,
  field: HTMLElement | null,
  card: character | undefined,
  searching: boolean,
): PaletteEntry[] {
  const pageCommand = (scope: PaletteScope, icon: Component, label: (t: typeof language) => string): PaletteEntry => ({
    id: `open:${scope}`,
    label: label(language),
    alias: label(languageEnglish),
    icon,
    page: { scope },
    hotkey: db.hotkeys.find(key => !key.disabled && paletteScope(key.action) === scope),
  })
  const shortcut = (action: keyof typeof language.hotkeyDesc, icon: Component): PaletteEntry => ({
    id: `hotkey:${action}`,
    label: language.hotkeyDesc[action],
    alias: languageEnglish.hotkeyDesc[action],
    icon,
    hotkey: db.hotkeys.find(key => key.action === action && !key.disabled),
    run: () => {
      if (action === 'home') leaveScreens(shell)
      runHotkeyAction(action, field)
    },
  })

  const bindsModel = card && db.showModelInSidebar !== false
  const openModelList = (slot: ModelSlot) => {
    overlayState.modelPresetListTarget = { slot, global: !bindsModel }
    overlayState.modelPresetListOpen = true
  }
  const auxModel = (slot: ModelSlot, name: (t: typeof language) => string): PaletteEntry => {
    const label = (t: typeof language) => t.commandPalette[bindsModel ? 'auxBinding' : 'auxPreset'](name(t))
    return {
      id: `model:${slot}`,
      label: label(language),
      alias: label(languageEnglish),
      icon: BotIcon,
      run: () => openModelList(slot),
    }
  }

  // A chat binding overrides the global choice, so only one is offered.
  const entries: PaletteEntry[] = [
    bindsModel ? shortcut('modelSelect', BotIcon) : menuCommand('modelPresets', BotIcon, () => openModelList('main')),
    auxModel('sub', t => t.commandPalette.auxDefault),
    card && db.showPresetInSidebar !== false
      ? shortcut('presets', FileTextIcon)
      : menuCommand('promptPresets', FileTextIcon, () => {
          overlayState.presetSelectCallback = null
          overlayState.presetListOpen = true
        }),
    card && db.showPersonaInSidebar !== false
      ? shortcut('persona', UserIcon)
      : menuCommand('personas', UserIcon, () => {
          overlayState.personaSelectCallback = null
          overlayState.personaListOpen = true
        }),
    menuCommand('themePresets', PaletteIcon, () => (overlayState.themePresetListOpen = true)),
  ]
  if (card) {
    if (db.hypaV3) {
      entries.push(menuCommand('hypa', BrainIcon, () => (overlayState.hypaV3ModalOpen = true)))
    }
    entries.push(pageCommand('replace', ReplaceIcon, t => t.commandPalette.replaceInChat))
  }
  if (keiClipboardEnabled()) entries.push(pageCommand('clipboard', ClipboardIcon, t => t.hotkeyDesc.keiClipboard))
  entries.push(
    menuCommand('characters', LayoutGridIcon, () => {
      leaveScreens(shell)
      shell.openGrid()
    }),
    shortcut('settings', SettingsIcon),
    pageCommand('settings', SearchIcon, t => t.searchSettingsButton),
  )
  if (!searching) return entries

  entries.push(
    auxModel('memory', t => t.axModelMemory),
    auxModel('translate', t => t.axModelTranslate),
    auxModel('otherAx', t => t.axModelOther),
  )
  if (db.hypaV3 && db.hypaV3Presets.length > 1) {
    entries.push(
      menuCommand('hypaPresets', BrainIcon, () => {
        overlayState.hypaV3PresetListOpen = true
      }),
    )
  }
  if (!uiState.settingsOpen) entries.push(shortcut('toggleSidebar', PanelLeftOpenIcon))
  if (card) {
    if (uiState.sideBarOpen) {
      if (uiState.botMakerMode) entries.push(shortcut('quickSettings', SlidersHorizontalIcon))
      entries.push(shortcut('toggleSidebarView', PanelLeftIcon))
    }
    entries.push(
      shortcut('focusInput', TextCursorInputIcon),
      shortcut('translate', LanguagesIcon),
      shortcut('edit', PencilIcon),
      shortcut('remove', Trash2Icon),
      shortcut('reroll', RefreshCwIcon),
      shortcut('unreroll', Undo2Icon),
      menuCommand('swipes', MessagesSquareIcon, () =>
        visibleMessageAction('.swipe-counter[data-context-action]')?.dispatchEvent(
          new MouseEvent('contextmenu', { cancelable: true }),
        ),
      ),
      shortcut('previewRequest', EyeIcon),
      shortcut('toggleLog', ScrollTextIcon),
      shortcut('prevChar', ArrowLeftIcon),
      shortcut('nextChar', ArrowRightIcon),
      shortcut('scrollToActiveChar', CrosshairIcon),
      ...composerMenu.commands,
      menuCommand('togglePresets', FolderHeartIcon, () => (overlayState.togglePresetsOpen = true)),
      menuCommand('newChat', MessageSquarePlusIcon, () => createNewChat(card).catch(alertError)),
      menuCommand('importChat', UploadIcon, importChat, true),
      menuCommand('exportChat', DownloadIcon, () => exportChat(getChatPage(card))),
      menuCommand('exportAllChats', FolderDownIcon, exportAllChats),
      menuCommand('lorebook', BookOpenIcon, () => {
        overlayState.activeLorebookOpen = true
      }),
    )
  }
  entries.push(menuCommand('assistant', SparklesIcon, () => (overlayState.assistantOpen = true)))
  if (field) entries.push(shortcut('popupEditor', MaximizeIcon))
  if (canUndo()) entries.push(shortcut('undo', Undo2Icon))
  entries.push(
    shortcut('home', HomeIcon),
    shortcut('toggleCSS', PaintbrushIcon),
    pageCommand('messages', TextSearchIcon, t => t.commandPalette.searchMessages),
    menuCommand('addCharacter', UserPlusIcon, () => {
      leaveScreens(shell)
      return addCharacter()
    }),
    menuCommand('realm', CompassIcon, () => {
      leaveScreens(shell)
      selectCharacter(-1)
      overlayState.realmOpen = true
    }),
    menuCommand('bookmarks', BookmarkCheckIcon, () => {
      leaveScreens(shell)
      overlayState.bookmarkListOpen = true
    }),
    menuCommand('drive', HardDriveIcon, () => shell.openDrive()),
  )
  return entries
}

function switchEntries(db: Database): PaletteEntry[] {
  return [
    ...db.modelPresets.map(({ id, name }) => ({
      id: `switch:model:${id}`,
      label: name,
      detail: language.modelPresetMenu,
      icon: BotIcon,
      run: () => {
        selectModelPreset(id, 'main', getCurrentChat())
        notifySuccess(language.modelPresetBindedSuccess)
      },
    })),
    ...db.botPresets.map(({ id, name }) => ({
      id: `switch:prompt:${id}`,
      label: name ?? '',
      detail: language.promptPresetMenu,
      icon: FileTextIcon,
      run: () => {
        if (db.showPresetInSidebar !== false) return bindPromptPresetToCurrentChat(id)
        changeToPreset(id)
        notifySuccess(language.commandPalette.switched(name))
      },
    })),
    ...db.personas.map(({ id, name, icon, note }, index) => ({
      id: `switch:persona:${id}`,
      label: name ?? '',
      alias: note,
      detail: note ? `${language.persona} · ${note}` : language.persona,
      portrait: icon,
      run: () => {
        if (db.showPersonaInSidebar !== false) return bindPersonaToCurrentChat(index)
        changeUserPersona(index)
        notifySuccess(language.commandPalette.switched(name))
      },
    })),
  ]
}

function pluginEntries(chatOpen: boolean): PaletteEntry[] {
  return Object.entries({
    hamburger: additionalHamburgerMenu,
    settings: additionalSettingsMenu,
    chat: chatOpen ? additionalChatMenu : [],
    floating: additionalFloatingActionButtons,
  }).flatMap(([source, menus]) =>
    menus.map(menu => ({
      id: `plugin:${source}:${menu.id}`,
      label: menu.name,
      detail: menu.pluginName,
      pluginIcon: menu,
      run: () => menu.callback(),
    })),
  )
}

function settingEntries(query: string, db: Database, shell: PaletteShell, score: (text: string) => number) {
  return searchSettings(query, db).map(result => ({
    entry: {
      id: `setting:${result.key}`,
      label: result.label,
      detail: result.location || undefined,
      icon: SettingsIcon,
      run: () => {
        shell.onNavigate()
        openSetting(result)
      },
    } satisfies PaletteEntry,
    score: result.rank ? minimumScore / result.rank : Math.max(minimumScore, score(result.label)),
  }))
}

function byScore(matches: { entry: PaletteEntry; score: number }[]) {
  return matches.sort((a, b) => b.score - a.score)
}

async function openMessage(hit: MessageSearchHit) {
  try {
    if (!(await navigateToStoredMessage(hit))) alertError(language.commandPalette.messageMissing)
  } catch (error) {
    console.error('[commandPalette] Could not open the message', error)
    alertError(language.commandPalette.messageMissing)
  }
}

export function messageGroups(
  hits: MessageSearchHit[],
  query: string,
  scope: PaletteScope,
  db: Database,
  shell: PaletteShell,
): PaletteGroup[] {
  const entries = hits.flatMap((hit): PaletteEntry[] => {
    const character = db.characters.find(({ chaId, trashTime }) => chaId === hit.characterId && !trashTime)
    const chat = character?.chats.find(({ id }) => id === hit.chatId)
    if (!character || !chat) return []
    return [
      {
        id: `message:${hit.characterId}:${hit.chatId}:${hit.messageId}`,
        label: character.name,
        detail: chat.name,
        portrait: character.image,
        excerpt: hit,
        run: () => {
          leaveScreens(shell)
          uiState.chatDeselected = false
          return openMessage(hit)
        },
      },
    ]
  })
  if (scope === 'all' && entries.length > messagePreviewLimit) {
    entries.splice(messagePreviewLimit, Infinity, {
      id: 'open:allMessages',
      label: language.commandPalette.allMessages,
      icon: TextSearchIcon,
      page: { scope: 'messages', query },
    })
  }
  return entries.length ? [{ id: 'message', title: language.commandPalette.messages, entries }] : []
}

export const swipeEntryId = (index: number) => `swipe:${index}`

export function swipeGroups(
  rawQuery: string,
  { originals, translations, current, select }: PaletteSwipes,
): PaletteGroup[] {
  const query = rawQuery.trim()
  const numbered = /^#?\d+$/.test(query) ? Number(query.replace('#', '')) - 1 : -1
  const pattern = query && new RegExp(escapeRegExp(query), 'iu')
  const excerptOf = (text?: string) => (pattern && text ? messageExcerpt(text, pattern) : null)
  const entries: PaletteEntry[] = []
  for (const [index, original] of originals.entries()) {
    const translation = translations[index]
    const excerpt = excerptOf(translation?.text) ?? excerptOf(original.text)
    if (query && !excerpt && index !== numbered) continue
    const entry = {
      id: swipeEntryId(index),
      label: `#${index + 1}`,
      icon: index === current ? CheckIcon : MessageSquareIcon,
      excerpt: excerpt ?? { before: (translation ?? original).preview, match: '', after: '' },
      run: () => select(index),
    }
    if (index === numbered) entries.unshift(entry)
    else entries.push(entry)
  }
  return entries.length ? [{ id: 'swipe', title: language.commandPalette.swipes, entries }] : []
}

export function paletteGroups(
  rawQuery: string,
  scope: PaletteScope,
  db: Database,
  shell: PaletteShell,
  field: HTMLElement | null = null,
): PaletteGroup[] {
  if (scope !== 'settings' && scope !== 'all') return []
  const query = rawQuery.trim()
  const pattern = hangulPattern(query)
  const score = (text: string) => {
    const direct = computeCommandScore(text, query)
    const match = pattern?.exec(text)?.[0]
    return match ? Math.max(direct, 0.9 * computeCommandScore(text, match)) : direct
  }
  const rank = (entries: PaletteEntry[]) =>
    entries
      .map(entry => {
        const alias = entry.alias && entry.alias !== entry.label ? score(entry.alias) : 0
        return { entry, score: Math.max(score(entry.label), alias) }
      })
      .filter(match => match.score >= minimumScore)

  if (scope === 'settings') {
    const entries = byScore(settingEntries(query, db, shell, score)).map(({ entry }) => entry)
    return entries.length ? [{ id: 'setting', title: language.settings, entries }] : []
  }
  const selected = db.characters[selIdState.selId]
  const card =
    !uiState.settingsOpen && !overlayState.realmOpen && !shell.chatCovered && !uiState.chatDeselected
      ? selected
      : undefined
  const commands = commandEntries(db, shell, field, card, !!query)
  const characters = db.characters.filter(card => !card.trashTime && card.chats.length)
  const plugins = pluginEntries(!!card)
  if (!query) {
    const recent = characters
      .filter(card => card !== selected && card.lastInteraction > 0)
      .sort((a, b) => b.lastInteraction - a.lastInteraction)
      .slice(0, recentLimit)
    return [
      { id: 'recent', title: language.recentChatsTitle, entries: recent.map(card => characterEntry(card, shell)) },
      { id: 'command', title: language.commandPalette.commands, entries: commands },
      { id: 'plugin', title: language.plugin, entries: plugins.slice(0, pluginPreviewLimit) },
    ].filter(group => group.entries.length)
  }
  const cards = characters.map(card => characterEntry(card, shell))
  const chats = characters.flatMap(card => card.chats.map((_, index) => chatEntry(card, index, shell)))
  return [
    { id: 'command', title: language.commandPalette.commands, matches: rank(commands) },
    { id: 'character', title: language.character, matches: rank(cards) },
    { id: 'chat', title: language.commandPalette.chats, matches: rank(chats) },
    { id: 'switch', title: language.commandPalette.switchTo, matches: card ? rank(switchEntries(db)) : [] },
    { id: 'setting', title: language.settings, matches: settingEntries(query, db, shell, score) },
    { id: 'plugin', title: language.plugin, matches: rank(plugins) },
  ]
    .filter(group => group.matches.length)
    .map(({ matches, ...group }) => ({ ...group, matches: byScore(matches) }))
    .sort((a, b) => b.matches[0].score - a.matches[0].score)
    .map(({ id, title, matches }) => ({ id, title, entries: matches.slice(0, groupLimit).map(({ entry }) => entry) }))
}
