import type { Component } from 'svelte'
import type { PalettePage } from './commandPalette'
import { captureClipboardTarget, editableFieldFor, type ClipboardTarget } from './gui/inputHandlers'
import { getChatPage } from 'src/ts/storage/chatSelection.svelte'
import type { character, Database } from './storage/database.svelte'
import type { MessageExcerpt } from './storage/nodeStorage'
import type { ModelSlot } from './preset/types'
import type { simpleCharacterArgument } from './parser/types'
import { INPUT_COMMIT_DEBOUNCE_MS } from './inputCommit'
import type { PopupEditorCommitMode, PopupEditorCommitResult } from './popupEditorCommit'
import { lgViewport, mdViewport } from './gui/breakpoints'
import { language } from 'src/lang'
import { languageEnglish } from 'src/lang/en'
import type { hubType } from './characterCards'

// Below Tailwind's lg breakpoint the sidebar overlays the chat instead of docking.
export const DynamicGUI = {
  get current() {
    return !lgViewport.current
  },
}

export const uiState = $state({
  loaded: false,
  sideBarOpen: lgViewport.current,
  sideBarClosing: false,
  leftBarCollapsed: false,
  chatDeselected: false,
  sidebarDevTool: false,
  // Keep the autopilot draft across sidebar tab unmounts.
  devToolAutopilot: [] as string[],
  settingsOpen: false,
  botMakerMode: false,
  moduleBackgroundEmbedding: '',
  hideIcon: false,
  safeMode: false,
  charConfigSubMenu: 0,
})

// Only trigger and parser code read this, at call time, so it needs no reactivity.
export const triggerRuntime = {
  currentTriggerId: null as string | null,
}
export interface BootBackupPromptData {
  estimate: number | null
  free: number | null
  total: number | null
  insufficient: boolean
  resolve: (mode: 'skip' | 'snapshot' | 'full') => void
}
export interface LoadingOverlayData {
  active: boolean
  text: string
  onCancel?: (() => void) | null
  owner?: symbol
}

export const overlayState = $state({
  realmOpen: false,
  realmInfo: null as hubType | null,
  presetListOpen: false,
  // Binding pickers pass an empty ID to clear the current chat's binding.
  presetSelectCallback: null as ((id: string) => void) | null,
  modelPresetListOpen: false,
  modelPresetListTarget: { slot: 'main' as ModelSlot, global: false },
  requestPreviewOpen: false,
  activeLorebookOpen: false,
  modelProfileBrowserOpen: false,
  modelPresetCreateCallback: null as ((id: string) => void) | null,
  modelProfileReplaceTarget: null as string | null,
  modelPresetEditId: null as string | null,
  chatListOpen: false,
  moduleListOpen: false,
  themePresetListOpen: false,
  personaListOpen: false,
  // Binding pickers pass -1 to clear the current chat's binding.
  personaSelectCallback: null as ((index: number) => void) | null,
  hypaV3PresetListOpen: false,
  bookmarkListOpen: false,
  commandPalette: null as { page: PalettePage; field: HTMLElement | null; target: ClipboardTarget } | null,
  hypaV3ModalOpen: false,
  manualSummaryRange: null as { start: number; end: number } | null,
  assistantOpen: false,
  get assistantFullscreen() {
    return this.assistantOpen && !mdViewport.current
  },
  // Separate state lets child alertConfirm/alertInput overlays open without overwriting the selector.
  togglePresetsOpen: false,
  hypaV3Progress: null as { message: string; queued: number } | null,
  bootBackupPrompt: null as BootBackupPromptData | null,
  loadingOverlay: { active: false, text: '', onCancel: null } as LoadingOverlayData,
})

export function openCommandPalette(page: PalettePage, source: HTMLElement | ClipboardTarget = editableFieldFor()) {
  const current = overlayState.commandPalette
  if (current) current.page = page
  else if (typeof source === 'function') overlayState.commandPalette = { page, field: null, target: source }
  else overlayState.commandPalette = { page, field: source, target: captureClipboardTarget(source) }
}

// Shared state rather than component state so routing and settings search can open a page on a given tab.
export const settingsMenu = $state({
  index: -1,
  addon: 0,
  system: 0,
  adminStats: 0,
  accessibility: 0,
  hotkey: 0,
  display: 0,
  advanced: 0,
  language: 0,
  promptPreset: 0,
  otherBots: 0,
  inlayGallery: 0,
  modelPresetTab: 0,
})

export type SettingsSubmenuKey = Exclude<keyof typeof settingsMenu, 'index'>
let selectedCharIndex = $state(-1)
export const selIdState = {
  get selId() {
    return selectedCharIndex
  },
}

export function selectCharacter(id: number) {
  if (id === selectedCharIndex) return
  selectedCharIndex = id
  // Apply synchronously so callers immediately see the selected chat's always-on memory toggle.
  const char = DBState?.db?.characters?.[id]
  if (char && DBState.db.hypaV3 && DBState.db.hypaV3Presets?.[DBState.db.hypaV3PresetId]?.settings?.alwaysToggleOn) {
    if (char.chats?.[getChatPage(char)]) char.chats[getChatPage(char)].supaMemory = true
  }
}

// Svelte cannot track async regex/CBS/Lua rendering; edits and script reloads must invalidate explicitly.
let displayRevision = $state(0)
let chatRoomRevision = $state(0)
let messageRevisions = $state.raw<Record<number, number>>({})
export const renderRevision = {
  get display() {
    return displayRevision
  },
  get chatRoom() {
    return chatRoomRevision
  },
  get messages() {
    return messageRevisions
  },
}

export function invalidateDisplay() {
  messageRevisions = {}
  displayRevision++
}

// Room switches must refresh background/script caches without invalidating every room's parsed messages.
export function invalidateChatRoom() {
  messageRevisions = {}
  chatRoomRevision++
}

export function invalidateChatMessageRender(...messageIndexes: number[]) {
  const revisions = { ...messageRevisions }
  for (const index of messageIndexes) revisions[index] = (revisions[index] ?? 0) + 1
  messageRevisions = revisions
}

interface MessageScrollTarget {
  index: number
  characterId: string
  chatId: string
  messageId?: string
  excerpt?: MessageExcerpt
}
export const messageScroll = $state({ target: null as MessageScrollTarget | null })

export function applyCustomCSS(css: string) {
  const q = document.querySelector('#customcss')
  if (q) {
    q.textContent = css
  } else {
    const s = document.createElement('style')
    s.id = 'customcss'
    s.textContent = css
    document.body.appendChild(s)
  }
}

export function createSimpleCharacter(char: character) {
  if (!char) return null
  const simpleChar: simpleCharacterArgument = {
    type: 'simple',
    name: char.name,
    customscript: char.customscript,
    chaId: char.chaId,
    additionalAssets: char.additionalAssets,
    emotionImages: char.emotionImages,
    triggerscript: char.triggerscript,
    prebuiltAssetStyle: char.prebuiltAssetStyle,
  }
  return simpleChar
}

export const DBState = $state({
  db: {} as Database,
})
export const LoadingStatusState = $state({
  text: '',
})

/** A late completion must not hide the overlay claimed by a newer operation. */
export function claimLoadingOverlay(text: string, onCancel: (() => void) | null = null): () => void {
  const owner = Symbol('loading-overlay')
  overlayState.loadingOverlay = { active: true, text, onCancel, owner }
  return () => {
    if (overlayState.loadingOverlay.owner === owner) {
      overlayState.loadingOverlay = { active: false, text: '', onCancel: null }
    }
  }
}

export function dismissClaimedLoadingOverlay(): void {
  if (overlayState.loadingOverlay.owner !== undefined) {
    overlayState.loadingOverlay = { active: false, text: '', onCancel: null }
  }
}

export const QuickSettings = $state({
  open: false,
  index: 0,
})
const menuLabels = {
  themePresets: t => t.themePresets,
  hypa: t => t.hypaMemoryV3Modal,
  characters: t => t.characterList,
  modelPresets: t => t.modelPresetMenu,
  promptPresets: t => `${t.promptPresetMenu} ${t.presets}`,
  personas: t => t.persona,
  hypaPresets: t => `${t.longTermMemory} ${t.presets}`,
  togglePresets: t => t.togglePresetList,
  newChat: t => t.newChat,
  importChat: t => t.commandPalette.importChat,
  exportChat: t => t.commandPalette.exportChat,
  exportAllChats: t => t.commandPalette.exportAllChats,
  lorebook: t => t.devToolTokens.activeLorebook,
  assistant: t => t.assistant.title,
  addCharacter: t => t.addCharacter,
  realm: t => t.getMoreCharacters,
  bookmarks: t => t.bookmark.plural,
  drive: t => t.serverDrive.title,
  chatList: t => t.chatList,
  stopTTS: t => t.ttsStop,
  postFile: t => t.postFile,
  imageGeneration: t => t.imageGeneration,
  translator: t => t.translator,
  modules: t => t.module.plural,
  onboarding: t => t.onboarding,
  clipboardHistory: t => t.keiClipboardHistory,
  reroll: t => t.reroll,
  swipes: t => t.commandPalette.swipes,
} satisfies Record<string, (t: typeof language) => string>

export function menuCommand(id: keyof typeof menuLabels, icon: Component, run: () => unknown, filePicker?: boolean) {
  const label = menuLabels[id]
  return { id: `open:${id}`, label: label(language), alias: label(languageEnglish), icon, run, filePicker }
}
export type MenuCommand = ReturnType<typeof menuCommand>
export const composerMenu = $state({ commands: [] as MenuCommand[] })

export type MenuDef = {
  name: string
  pluginName?: string
  menuKey?: string
  icon: string
  iconType: 'html' | 'img' | 'none'
  callback: () => unknown
  id: string
}
export type ChatPanelDef = { id: string; pluginName: string; html: string; className?: string }
export const additionalSettingsMenu = $state([] as MenuDef[])
export const additionalFloatingActionButtons = $state([] as MenuDef[])
export const additionalHamburgerMenu = $state([] as MenuDef[])
export const additionalChatMenu = $state([] as MenuDef[])
export const chatPanelStore = $state([] as ChatPanelDef[])
export const bodyIntercepterStore = $state(
  [] as { id: string; callback: (body: unknown, type: string) => Promise<unknown> }[],
)
export interface PopupEditorMetadata {
  label: string
  value: string
}
export interface PopupEditorOptions {
  value: string
  title?: string
  description?: string
  helpKey?: keyof typeof language.help
  metadata?: PopupEditorMetadata[]
  formatJson?: boolean
  mode?: 'plain' | 'cbs'
  imageTags?: boolean
  commitMode?: PopupEditorCommitMode
  debounceMs?: number
  hideCancel?: boolean
  submitKind?: 'save' | 'send' | 'download'
  /** Writes through the source field's commit path; omit for a read-only viewer. */
  onCommit?: (value: string) => PopupEditorCommitResult | Promise<PopupEditorCommitResult>
  onSubmit?: (value: string) => PopupEditorCommitResult | Promise<PopupEditorCommitResult>
}

export const popUpEditorStore = $state({
  open: false,
  value: '',
  originalValue: '',
  title: '',
  description: '',
  helpKey: undefined as PopupEditorOptions['helpKey'],
  metadata: [] as PopupEditorMetadata[],
  formatJson: false,
  mode: 'cbs' as 'plain' | 'cbs',
  imageTags: false,
  commitMode: 'submit' as PopupEditorCommitMode,
  debounceMs: INPUT_COMMIT_DEBOUNCE_MS,
  hideCancel: false,
  submitKind: 'save' as NonNullable<PopupEditorOptions['submitKind']>,
  onCommit: null as null | ((value: string) => PopupEditorCommitResult | Promise<PopupEditorCommitResult>),
  onSubmit: null as null | ((value: string) => PopupEditorCommitResult | Promise<PopupEditorCommitResult>),
})

export function showPopupEditor(options: PopupEditorOptions) {
  popUpEditorStore.value = options.value
  popUpEditorStore.originalValue = options.value
  popUpEditorStore.title = options.title ?? ''
  popUpEditorStore.description = options.description ?? ''
  popUpEditorStore.helpKey = options.helpKey
  popUpEditorStore.metadata = options.metadata ?? []
  popUpEditorStore.formatJson = options.formatJson ?? false
  popUpEditorStore.mode = options.mode ?? 'cbs'
  popUpEditorStore.imageTags = options.imageTags ?? false
  popUpEditorStore.commitMode = options.commitMode ?? 'submit'
  popUpEditorStore.debounceMs = options.debounceMs ?? INPUT_COMMIT_DEBOUNCE_MS
  popUpEditorStore.hideCancel = options.hideCancel ?? false
  popUpEditorStore.submitKind = options.submitKind ?? 'save'
  popUpEditorStore.onCommit = options.onCommit ?? null
  popUpEditorStore.onSubmit = options.onSubmit ?? null
  popUpEditorStore.open = true
}
