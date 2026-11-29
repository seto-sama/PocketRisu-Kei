import { alertRequestData, alertSelect, doingAlert, requestDiagnosticsTabs } from "./alert.svelte"
import { getCurrentChat, getDatabase  } from "./storage/database.svelte"
import { changeChar } from './characters'
import {
    QuickSettings,
    uiState,
    overlayState,
    selectCharacter,
    selIdState,
} from "./stores.svelte"
import { language } from "src/lang"
import { updateTextThemeAndCSS } from "./gui/colorscheme"
import { defaultHotkeys, hotkeyMatches, isSupportedHotkey } from "./defaulthotkeys"
import { bindPersonaToCurrentChat, bindPromptPresetToCurrentChat } from "./chatBindings"
import { resolveRequestDiagnosticContext } from "./requestDiagnostics"
import { copySelectionToSystemClipboard, openKeiClipboardPicker } from './clipboard/keiClipboard.svelte'
import { editableFieldFor, requestPopupEditor } from './gui/editableField'
import { installMultiFingerTap } from './gui/multiFingerTap'
import { handleTextEntryEscape, isTextEntryElement, requestDialogCloseAction } from './gui/escapeKey'
import { canUndo, undoLastAction } from './undo'

let hotkeyInitialized = false

export function initHotkey() {
    if (hotkeyInitialized) return
    hotkeyInitialized = true

    // Capture app Undo even when a toolbar stops bubbling; text fields retain native Undo.
    window.addEventListener('keydown', (event) => {
        const hotkeys = getDatabase()?.hotkeys ?? defaultHotkeys
        const undoHotkey = hotkeys.find(hotkey => hotkey.action === 'undo')
        if (hotkeyMatches(undoHotkey, event)) {
            if (!event.defaultPrevented && !isTextEntryElement(document.activeElement)
                && !event.isComposing && !event.repeat && !doingAlert() && canUndo()) {
                event.preventDefault()
                event.stopPropagation()
                void undoLastAction()
            }
            return
        }
        if (event.key !== 'Escape' || event.isComposing) return
        const activeElement = document.activeElement as HTMLElement | null
        if (!isTextEntryElement(activeElement)) return
        const focusReturnTarget = activeElement.closest<HTMLElement>('[role="dialog"][tabindex]')
        event.preventDefault()
        event.stopImmediatePropagation()
        if (handleTextEntryEscape(activeElement)) return
        activeElement.blur()
        focusReturnTarget?.focus({ preventScroll: true })
    }, true)

    document.addEventListener('keydown', async (event) => {
        const activeElement = document.activeElement as HTMLElement | null
        const focusedTextEntry = isTextEntryElement(activeElement)
        if (event.defaultPrevented) return
        // Shift alone only types capitals, so it never turns text entry into a hotkey.
        if (
            !event.ctrlKey &&
            !event.altKey &&
            !event.metaKey &&
            focusedTextEntry
        ) {
            return
        }

        const database = getDatabase()
        const hotkeys = database?.hotkeys ?? defaultHotkeys
        let handled = false

        for (const hotkey of hotkeys) {
            if (!isSupportedHotkey(hotkey)) continue
            if (!hotkeyMatches(hotkey, event)) continue

                switch (hotkey.action) {
                case 'reroll':
                    handled = clickVisibleMessageAction('.button-icon-reroll')
                    break
                case 'unreroll':
                    handled = clickVisibleMessageAction('.button-icon-unreroll')
                    break
                case 'translate':
                    handled = clickVisibleMessageAction('.button-icon-translate')
                    break
                case 'remove':
                    handled = clickVisibleMessageAction('.button-icon-remove')
                    break
                case 'edit':
                    handled = clickVisibleMessageAction('.button-icon-edit')
                    if (handled) {
                        setTimeout(() => focusQuery('.message-edit-area'), 100)
                    }
                    break
                case 'focusInput':
                    handled = focusQuery('.text-input-area')
                    break
                case 'settings':
                    uiState.settingsOpen = !uiState.settingsOpen
                    handled = true
                    break
                case 'home':
                    selectCharacter(-1)
                    handled = true
                    break
                case 'presets':
                    if (!getCurrentChat()) break
                    overlayState.presetSelectCallback = bindPromptPresetToCurrentChat
                    overlayState.presetListOpen = !overlayState.presetListOpen
                    handled = true
                    break
                case 'persona':
                    if (!getCurrentChat()) break
                    overlayState.personaSelectCallback = bindPersonaToCurrentChat
                    overlayState.personaListOpen = !overlayState.personaListOpen
                    handled = true
                    break
                case 'modelSelect':
                    if (!getCurrentChat()) break
                    overlayState.modelPresetListOpen = !overlayState.modelPresetListOpen
                    handled = true
                    break
                case 'toggleCSS':
                    uiState.safeMode = !uiState.safeMode
                    updateTextThemeAndCSS()
                    handled = true
                    break
                case 'prevChar':
                    handled = selectAdjacentCharacter(-1)
                    break
                case 'nextChar':
                    handled = selectAdjacentCharacter(1)
                    break
                case 'quickMenu':
                    void quickMenu()
                    handled = true
                    break
                case 'previewRequest':
                    overlayState.requestPreviewOpen = true
                    handled = true
                    break
                case 'toggleLog':
                    handled = openVisibleMessageRequestLog()
                    break
                case 'quickSettings':
                    if (!isSelectedCharacterSidebarAvailable()) break
                    if (uiState.botMakerMode) {
                        QuickSettings.open = !QuickSettings.open
                        QuickSettings.index = 0
                    }
                    // Keep the application shortcut from falling through to a
                    // browser/desktop-host Ctrl+Q action while the chat tab is active.
                    handled = true
                    break
                case 'toggleSidebarView':
                    if (!isSelectedCharacterSidebarAvailable()) break

                    if (uiState.botMakerMode) {
                        uiState.botMakerMode = false
                        QuickSettings.open = false
                    } else {
                        uiState.botMakerMode = true
                    }
                    uiState.sidebarDevTool = false
                    handled = true
                    break
                case 'scrollToActiveChar':
                    window.dispatchEvent(new CustomEvent('scrollToActiveCharacter'))
                    handled = true
                    break
                case 'keiClipboard':
                    handled = openKeiClipboardPicker()
                    break
                case 'systemCopy':
                    handled = copySelectionToSystemClipboard()
                    break
                case 'popupEditor':
                    // The shared textarea owns this action so it can bind the edited
                    // value back to the field that opened the popup.
                    break
            }

            if (handled) break
        }

        if (handled) {
            event.preventDefault()
            event.stopPropagation()
            return
        }

        if (event.key === 'Escape') {
            if (doingAlert() || document.querySelector('[aria-modal="true"][data-state="open"]')) {
                event.preventDefault()
                return
            }
            if (requestDialogCloseAction()) {
                event.preventDefault()
            }
        }
    })

    // Touch gestures are the mobile entry points, so they stay on even when the
    // matching keyboard hotkey is disabled.
    installMultiFingerTap((fingers, target) => {
        switch (fingers) {
            case 2:
                return openKeiClipboardPicker(editableFieldFor(target))
            case 3:
                if (!doingAlert()) void quickMenu()
                return true
            case 4:
                return requestPopupEditor(editableFieldFor(target))
            default:
                return false
        }
    })

}

function isSelectedCharacterSidebarAvailable(): boolean {
    return uiState.sideBarOpen && selIdState.selId >= 0 && !uiState.settingsOpen
}

export function findMostVisibleMessageAction(root: HTMLElement, selector: string): HTMLElement | null {
    const message = findMostVisibleMessage(root, (candidate) => !!candidate.querySelector(selector))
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
        const fullyVisible = visibleArea > 0
            && rect.top >= viewport.top
            && rect.right <= viewport.right
            && rect.bottom <= viewport.bottom
            && rect.left >= viewport.left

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

function clickVisibleMessageAction(selector: string): boolean {
    const root = document.querySelector<HTMLElement>('[data-chat-scroll-root]')
    const element = root ? findMostVisibleMessageAction(root, selector) : null
    if (!element) return false
    element.click()
    return true
}

function openVisibleMessageRequestLog(): boolean {
    const root = document.querySelector<HTMLElement>('[data-chat-scroll-root]')
    const chat = getCurrentChat()
    if (!root || !chat) return false

    const target = findMostVisibleMessage(root, (element) => {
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

export function getSidebarCharacterOrder(database: {
    characters: { chaId: string; trashTime?: number }[]
    characterOrder: (string | { data: string[] })[]
}): string[] {
    const characterIds = new Set(database.characters.filter(character => !character.trashTime).map(character => character.chaId))
    const orderedIds = (database.characterOrder ?? []).flatMap((entry) =>
        typeof entry === 'string' ? [entry] : (entry?.data ?? [])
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

export async function quickMenu(){
    const db = getDatabase()
    const showHypaV3 = db.hypaV3 && db.hypaV3Presets?.length > 1

    const options = [
        language.modelPresetMenu,
        `${language.promptPresetMenu} ${language.presets}`,
        language.persona,
        language.themePresets,
        ...(showHypaV3 ? [language.longTermMemory + ' ' + language.presets] : []),
        language.cancel
    ]

    const sel = parseInt(await alertSelect(options))
    let idx = 0
    if(sel === idx++){
        overlayState.modelPresetListOpen = !overlayState.modelPresetListOpen
    }
    else if(sel === idx++){
        overlayState.presetListOpen = !overlayState.presetListOpen
    }
    else if(sel === idx++){
        overlayState.personaListOpen = !overlayState.personaListOpen
        overlayState.personaSelectCallback = null
    }
    else if(sel === idx++){
        overlayState.themePresetListOpen = !overlayState.themePresetListOpen
    }
    else if(showHypaV3 && sel === idx++){
        overlayState.hypaV3PresetListOpen = true
    }
}
