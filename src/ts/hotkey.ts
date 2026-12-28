import { alertConfirm, alertRequestData, doingAlert, requestDiagnosticsTabs } from './alert.svelte'
import { getCurrentChat, getDatabase } from './storage/database.svelte'
import { changeChar } from './characters'
import { QuickSettings, uiState, overlayState, openCommandPalette, selectCharacter, selIdState } from './stores.svelte'
import { language } from 'src/lang'
import { updateTextThemeAndCSS } from './gui/colorscheme'
import { fingerTapActions, hotkeyMatches } from './defaulthotkeys'
import { bindPersonaToCurrentChat, bindPromptPresetToCurrentChat } from './chatBindings'
import { resolveRequestDiagnosticContext } from './requestDiagnostics'
import {
  copySelectionToSystemClipboard,
  keiClipboardActions,
  keiClipboardEnabled,
} from './clipboard/keiClipboard.svelte'
import { requestPopupEditor } from './gui/editableField'
import { editableFieldFor, installInputHandlers } from './gui/inputHandlers'
import { installShakeGesture } from './gui/shakeGesture'
import { handleTextEntryEscape, isTextEntryElement, requestDialogCloseAction } from './gui/escapeKey'
import { dismissPopover } from './gui/nativePopovers'
import { isTopOverlayLayer } from './gui/overlayStack'
import { dismissPluginOverlay } from './plugins/apiV3/dismiss'
import { canUndo, undoLastAction } from './undo'
import type { PaletteScope } from './commandPalette'

export function installAppInput() {
  const controller = new AbortController()
  const { signal } = controller
  const hotkeys = () => getDatabase().hotkeys

  // Toolbars can stop bubbling. Editors keep native Undo.
  window.addEventListener(
    'keydown',
    event => {
      if (event.defaultPrevented || event.isComposing) return
      const field = isTextEntryElement(document.activeElement) ? document.activeElement : null
      const undo = hotkeys().find(key => key.action === 'undo')
      if (hotkeyMatches(undo, event)) {
        if (!event.repeat && !field && runHotkeyAction('undo', event.target)) {
          event.preventDefault()
          event.stopPropagation()
        }
        return
      }
      if (event.key !== 'Escape') return
      const consumed =
        event.repeat || (isTopOverlayLayer(0) && !doingAlert() && (dismissPopover() || dismissPluginOverlay()))
      if (!consumed && !field) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (consumed || handleTextEntryEscape(field)) return
      const focusReturnTarget = field.closest<HTMLElement>('[role="dialog"][tabindex]')
      field.blur()
      focusReturnTarget?.focus({ preventScroll: true })
    },
    { capture: true, signal },
  )
  installInputHandlers({
    signal,
    ...keiClipboardActions(signal),
    hotkeys,
    tap: fingers => fingerTapActions(getDatabase().mobileGestures)[fingers],
    run: runHotkeyAction,
  })
  document.addEventListener(
    'keydown',
    event => {
      if (event.defaultPrevented || event.key !== 'Escape') return
      if (
        doingAlert() ||
        document.querySelector('[aria-modal="true"][data-state="open"]') ||
        requestDialogCloseAction()
      ) {
        event.preventDefault()
      }
    },
    { signal },
  )
  installShakeGesture(() => void runShakeGesture(), signal)
  return () => controller.abort()
}

async function runShakeGesture() {
  const { shake, shakeConfirm } = getDatabase().mobileGestures
  if (!shake || doingAlert() || (shake === 'undo' && !canUndo())) return
  // The confirmation steals focus, so resolve the field the action targets first.
  const target = document.activeElement
  if (shakeConfirm && !(await alertConfirm(language.shakeGestureConfirm(language.hotkeyDesc[shake] ?? shake)))) return
  runHotkeyAction(shake, target)
}

export function paletteScope(action: string): PaletteScope | undefined {
  if (action === 'quickMenu') return 'all'
  if (action === 'keiClipboard' && keiClipboardEnabled()) return 'clipboard'
}

export function runHotkeyAction(action: string, target: EventTarget | null): boolean {
  const scope = paletteScope(action)
  if (scope) {
    if (doingAlert()) return true
    if (scope === 'all' && overlayState.commandPalette) overlayState.commandPalette = null
    else openCommandPalette({ scope }, editableFieldFor(target))
    return true
  }
  switch (action) {
    case 'reroll':
    case 'unreroll':
    case 'translate':
    case 'remove':
      return clickVisibleMessageAction(`.button-icon-${action}`)
    case 'edit':
      if (!clickVisibleMessageAction(`.button-icon-${action}`)) return false
      setTimeout(() => focusQuery('.message-edit-area'), 100)
      return true
    case 'focusInput':
      return focusQuery('.text-input-area')
    case 'settings':
      uiState.settingsOpen = !uiState.settingsOpen
      return true
    case 'home':
      selectCharacter(-1)
      return true
    case 'presets':
      if (!getCurrentChat()) return false
      overlayState.presetSelectCallback =
        getDatabase().showPresetInSidebar === false ? null : bindPromptPresetToCurrentChat
      overlayState.presetListOpen = !overlayState.presetListOpen
      return true
    case 'persona':
      if (!getCurrentChat()) return false
      overlayState.personaSelectCallback =
        getDatabase().showPersonaInSidebar === false ? null : bindPersonaToCurrentChat
      overlayState.personaListOpen = !overlayState.personaListOpen
      return true
    case 'modelSelect':
      if (!getCurrentChat()) return false
      overlayState.modelPresetListTarget = { slot: 'main', global: false }
      overlayState.modelPresetListOpen = !overlayState.modelPresetListOpen
      return true
    case 'toggleCSS':
      uiState.safeMode = !uiState.safeMode
      updateTextThemeAndCSS()
      return true
    case 'prevChar':
      return selectAdjacentCharacter(-1)
    case 'nextChar':
      return selectAdjacentCharacter(1)
    case 'previewRequest':
      overlayState.requestPreviewOpen = true
      return true
    case 'toggleLog':
      return openVisibleMessageRequestLog()
    case 'quickSettings':
      if (!isSelectedCharacterSidebarAvailable()) return false
      if (uiState.botMakerMode) {
        QuickSettings.open = !QuickSettings.open
        QuickSettings.index = 0
      }
      // Prevent Ctrl+Q from falling through to the browser or desktop host while chat is active.
      return true
    case 'toggleSidebar':
      // Settings cover the sidebar, but Ctrl+B must still not reach the browser's bookmark shortcut.
      if (!uiState.settingsOpen) toggleSidebar()
      return true
    case 'toggleSidebarView':
      if (!isSelectedCharacterSidebarAvailable()) return false
      if (uiState.botMakerMode) {
        uiState.botMakerMode = false
        QuickSettings.open = false
      } else {
        uiState.botMakerMode = true
      }
      uiState.sidebarDevTool = false
      return true
    case 'scrollToActiveChar':
      window.dispatchEvent(new CustomEvent('scrollToActiveCharacter'))
      return true
    case 'systemCopy':
      return copySelectionToSystemClipboard()
    case 'popupEditor':
      return requestPopupEditor(editableFieldFor(target))
    case 'undo':
      if (doingAlert() || !canUndo()) return false
      void undoLastAction()
      return true
    default:
      return false
  }
}

export function toggleSidebar() {
  // Sidebar clears sideBarOpen itself once its closing animation ends.
  uiState.sideBarClosing = uiState.sideBarOpen && !uiState.sideBarClosing
  uiState.sideBarOpen = true
}

function isSelectedCharacterSidebarAvailable(): boolean {
  return uiState.sideBarOpen && selIdState.selId >= 0 && !uiState.settingsOpen
}

export function findMostVisibleMessageAction(root: HTMLElement, selector: string): HTMLElement | null {
  const message = findMostVisibleMessage(root, candidate => !!candidate.querySelector(selector))
  return message?.querySelector<HTMLElement>(selector) ?? null
}

export function findMostVisibleMessage(
  root: HTMLElement,
  isEligible: (message: HTMLElement) => boolean = () => true,
): HTMLElement | null {
  const viewport = root.getBoundingClientRect()
  let fullyVisibleMessage: HTMLElement | null = null
  let fullyVisibleBottom = Number.NEGATIVE_INFINITY
  let bestMessage: HTMLElement | null = null
  let bestArea = 0
  let bestTop = Number.NEGATIVE_INFINITY
  for (const message of root.querySelectorAll<HTMLElement>('[data-chat-index]')) {
    if (!isEligible(message)) continue
    const rect = message.getBoundingClientRect()
    const visibleWidth = Math.max(0, Math.min(rect.right, viewport.right) - Math.max(rect.left, viewport.left))
    const visibleHeight = Math.max(0, Math.min(rect.bottom, viewport.bottom) - Math.max(rect.top, viewport.top))
    const visibleArea = visibleWidth * visibleHeight
    const fullyVisible =
      visibleArea > 0 &&
      rect.top >= viewport.top &&
      rect.right <= viewport.right &&
      rect.bottom <= viewport.bottom &&
      rect.left >= viewport.left
    if (fullyVisible) {
      if (rect.bottom > fullyVisibleBottom) {
        fullyVisibleMessage = message
        fullyVisibleBottom = rect.bottom
      }
      continue
    }
    if (visibleArea > bestArea || (visibleArea === bestArea && visibleArea > 0 && rect.top > bestTop)) {
      bestMessage = message
      bestArea = visibleArea
      bestTop = rect.top
    }
  }
  return fullyVisibleMessage ?? bestMessage
}

export function visibleMessageAction(selector: string): HTMLElement | null {
  const root = document.querySelector<HTMLElement>('[data-chat-scroll-root]')
  return root ? findMostVisibleMessageAction(root, selector) : null
}

function clickVisibleMessageAction(selector: string): boolean {
  const element = visibleMessageAction(selector)
  if (!element) return false
  element.click()
  return true
}

function openVisibleMessageRequestLog(): boolean {
  const root = document.querySelector<HTMLElement>('[data-chat-scroll-root]')
  const chat = getCurrentChat()
  if (!root || !chat) return false
  const target = findMostVisibleMessage(root, element => {
    const index = Number(element.dataset.chatIndex)
    if (!Number.isInteger(index)) return false
    const message = chat.message[index]
    if (!message) return false
    const context = resolveRequestDiagnosticContext(message, message.generationInfo)
    return Object.keys(context.generationInfo).length > 0
  })
  if (!target) return false
  const index = Number(target.dataset.chatIndex)
  const message = chat.message[index]
  const context = resolveRequestDiagnosticContext(message, message.generationInfo)
  alertRequestData({ genInfo: context.generationInfo, idx: index, initialTab: requestDiagnosticsTabs.requestLog })
  return true
}

function focusQuery(selector: string): boolean {
  const element = document.querySelector<HTMLElement>(selector)
  if (!element) return false
  element.focus()
  return true
}

function getSidebarCharacterOrder(database: {
  characters: { chaId: string; trashTime?: number }[]
  characterOrder: (string | { data: string[] })[]
}): string[] {
  const characterIds = new Set(
    database.characters.filter(character => !character.trashTime).map(character => character.chaId),
  )
  const orderedIds = (database.characterOrder ?? []).flatMap(entry =>
    typeof entry === 'string' ? [entry] : (entry?.data ?? []),
  )
  return orderedIds.filter(id => characterIds.has(id))
}

function selectAdjacentCharacter(direction: -1 | 1): boolean {
  const database = getDatabase()
  const sidebarOrder = getSidebarCharacterOrder(database)
  const currentCharacterId = database.characters[selIdState.selId]?.chaId
  const currentIndex = sidebarOrder.indexOf(currentCharacterId)
  const nextIndex = currentIndex + direction
  if (currentIndex < 0 || nextIndex < 0 || nextIndex >= sidebarOrder.length) return false
  if (!changeChar(sidebarOrder[nextIndex])) return false
  overlayState.realmOpen = false
  return true
}
