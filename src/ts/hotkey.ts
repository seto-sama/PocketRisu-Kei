import { alertConfirm, alertRequestData, alertSelect, doingAlert, requestDiagnosticsTabs } from './alert.svelte'
import { getCurrentChat, getDatabase } from './storage/database.svelte'
import { changeChar } from './characters'
import { QuickSettings, uiState, overlayState, selectCharacter, selIdState } from './stores.svelte'
import { language } from 'src/lang'
import { updateTextThemeAndCSS } from './gui/colorscheme'
import { defaultHotkeys, defaultMobileGestures, hotkeyMatches, isSupportedHotkey } from './defaulthotkeys'
import { bindPersonaToCurrentChat, bindPromptPresetToCurrentChat } from './chatBindings'
import { resolveRequestDiagnosticContext } from './requestDiagnostics'
import { copySelectionToSystemClipboard, openKeiClipboardPicker } from './clipboard/keiClipboard.svelte'
import { editableFieldFor, requestPopupEditor } from './gui/editableField'
import { installMultiFingerTap } from './gui/multiFingerTap'
import { installShakeGesture } from './gui/shakeGesture'
import { handleTextEntryEscape, isTextEntryElement, requestDialogCloseAction } from './gui/escapeKey'
import { canUndo, undoLastAction } from './undo'

let hotkeyInitialized = false

export function initHotkey() {
    if (hotkeyInitialized) return
    hotkeyInitialized = true

    // Capture app Undo even when a toolbar stops bubbling; text fields retain native Undo.
    window.addEventListener(
        'keydown',
        event => {
            const hotkeys = getDatabase()?.hotkeys ?? defaultHotkeys
            const undoHotkey = hotkeys.find(hotkey => hotkey.action === 'undo')
            if (hotkeyMatches(undoHotkey, event)) {
                if (
                    !event.defaultPrevented &&
                    !isTextEntryElement(document.activeElement) &&
                    !event.isComposing &&
                    !event.repeat &&
                    runHotkeyAction('undo', event.target)
                ) {
                    event.preventDefault()
                    event.stopPropagation()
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
        },
        true,
    )

    document.addEventListener('keydown', async event => {
        const activeElement = document.activeElement as HTMLElement | null
        const focusedTextEntry = isTextEntryElement(activeElement)
        if (event.defaultPrevented) return
        // Shift alone only types capitals, so it never turns text entry into a hotkey.
        if (!event.ctrlKey && !event.altKey && !event.metaKey && focusedTextEntry) {
            return
        }

        const database = getDatabase()
        const hotkeys = database?.hotkeys ?? defaultHotkeys
        let handled = false

        for (const hotkey of hotkeys) {
            if (!isSupportedHotkey(hotkey) || hotkey.action === 'undo') continue
            if (!hotkeyMatches(hotkey, event)) continue
            handled = runHotkeyAction(hotkey.action, event.target)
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

    // Touch gestures stay available even when the matching keyboard hotkey is disabled.
    installMultiFingerTap((fingers, target) => {
        const gestures = getDatabase()?.mobileGestures ?? defaultMobileGestures
        const action = { 2: gestures.twoFingerTap, 3: gestures.threeFingerTap, 4: gestures.fourFingerTap }[fingers]
        return !!action && runHotkeyAction(action, target)
    })
    installShakeGesture(() => void runShakeGesture())
}

async function runShakeGesture() {
    const { shake, shakeConfirm } = getDatabase()?.mobileGestures ?? defaultMobileGestures
    if (!shake || doingAlert() || (shake === 'undo' && !canUndo())) return
    // The confirmation steals focus, so resolve the field the action targets first.
    const target = document.activeElement
    if (shakeConfirm && !(await alertConfirm(language.shakeGestureConfirm(language.hotkeyDesc[shake] ?? shake)))) return
    runHotkeyAction(shake, target)
}

export function runHotkeyAction(action: string, target: EventTarget | null): boolean {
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
            overlayState.presetSelectCallback = bindPromptPresetToCurrentChat
            overlayState.presetListOpen = !overlayState.presetListOpen
            return true
        case 'persona':
            if (!getCurrentChat()) return false
            overlayState.personaSelectCallback = bindPersonaToCurrentChat
            overlayState.personaListOpen = !overlayState.personaListOpen
            return true
        case 'modelSelect':
            if (!getCurrentChat()) return false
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
        case 'quickMenu':
            if (!doingAlert()) void quickMenu()
            return true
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
        case 'keiClipboard':
            return openKeiClipboardPicker(editableFieldFor(target))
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

export function getSidebarCharacterOrder(database: {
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

export async function quickMenu() {
    const db = getDatabase()
    const showHypaV3 = db.hypaV3 && db.hypaV3Presets?.length > 1

    const items = [
        {
            label: language.modelPresetMenu,
            select: () => {
                overlayState.modelPresetListOpen = !overlayState.modelPresetListOpen
            },
        },
        {
            label: `${language.promptPresetMenu} ${language.presets}`,
            select: () => {
                overlayState.presetListOpen = !overlayState.presetListOpen
            },
        },
        {
            label: language.persona,
            select: () => {
                overlayState.personaListOpen = !overlayState.personaListOpen
                overlayState.personaSelectCallback = null
            },
        },
        {
            label: language.themePresets,
            select: () => {
                overlayState.themePresetListOpen = !overlayState.themePresetListOpen
            },
        },
    ]
    if (showHypaV3) {
        items.push({
            label: language.longTermMemory + ' ' + language.presets,
            select: () => {
                overlayState.hypaV3PresetListOpen = true
            },
        })
    }

    const selected = await alertSelect([...items.map(item => item.label), language.cancel])
    items[parseInt(selected)]?.select()
}
