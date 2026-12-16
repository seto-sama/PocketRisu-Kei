// @vitest-environment happy-dom

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('./alert.svelte', async () => {
    return {
        alertRequestData: vi.fn(),
        alertMd: vi.fn(),
        alertSelect: vi.fn(),
        alertWait: vi.fn(),
        doingAlert: vi.fn(() => false),
    }
})
vi.mock('./storage/database.svelte', () => ({
    getCurrentChat: vi.fn(() => undefined),
    getDatabase: vi.fn(() => ({})),
}))
vi.mock('./stores.svelte', () => {
    const selIdState = { selId: -1 }
    return {
        settingsMenu: { adminStats: 0 },
        uiState: {
            botMakerMode: false,
            safeMode: false,
            sidebarDevTool: false,
            sideBarOpen: true,
            settingsOpen: false,
        },
        overlayState: {
            hypaV3PresetListOpen: false,
            modelPresetListOpen: false,
            personaListOpen: false,
            presetListOpen: false,
            themePresetListOpen: false,
            realmOpen: false,
            personaSelectCallback: null,
        },
        QuickSettings: { open: false, index: 0 },
        popUpEditorStore: { open: false },
        selIdState,
        selectCharacter: (id: number) => {
            selIdState.selId = id
        },
    }
})
vi.mock('src/lang', () => ({ language: {} }))
vi.mock('./gui/colorscheme', () => ({ updateTextThemeAndCSS: vi.fn() }))
vi.mock('./routing', () => ({ openSettings: vi.fn(), SettingsRoute: {} }))
vi.mock('./characters', () => ({ changeChar: vi.fn() }))
vi.mock('./undo', () => ({ canUndo: vi.fn(() => true), undoLastAction: vi.fn() }))

import { hotkeyMatches, isSupportedHotkey, type Hotkey } from './defaulthotkeys'
import { findMostVisibleMessageAction, getSidebarCharacterOrder, initHotkey } from './hotkey'
import { registerTextEntryEscapeHandler, requestEscapeAction } from './gui/escapeKey'
import { onPopupEditorRequest } from './gui/editableField'
import { canUndo, undoLastAction } from './undo'
import { doingAlert } from './alert.svelte'
import { getDatabase } from './storage/database.svelte'
import { QuickSettings, uiState, selectCharacter } from './stores.svelte'

afterEach(() => {
    document.body.replaceChildren()
    vi.restoreAllMocks()
    vi.clearAllMocks()
    vi.mocked(getDatabase).mockReturnValue({} as ReturnType<typeof getDatabase>)
})

describe('hotkeyMatches', () => {
    it('requires an exact, case-insensitive modifier match', () => {
        const hotkey = { key: 'R', ctrl: true, alt: true, action: 'reroll' }

        expect(hotkeyMatches(hotkey, new KeyboardEvent('keydown', { key: 'r', ctrlKey: true, altKey: true }))).toBe(
            true,
        )
        expect(
            hotkeyMatches(
                hotkey,
                new KeyboardEvent('keydown', { key: 'r', ctrlKey: true, altKey: true, shiftKey: true }),
            ),
        ).toBe(false)
        expect(
            hotkeyMatches(
                { key: 'v', shift: true, meta: true, action: 'keiClipboard' },
                new KeyboardEvent('keydown', { key: 'V', shiftKey: true }),
            ),
        ).toBe(false)
        expect(
            hotkeyMatches(
                { key: 'v', shift: true, meta: true, action: 'keiClipboard' },
                new KeyboardEvent('keydown', { key: 'V', shiftKey: true, metaKey: true }),
            ),
        ).toBe(true)
    })

    it('does not capture unmodified or Shift-only keys while typing in an input', () => {
        const input = document.createElement('textarea')
        document.body.appendChild(input)
        input.focus()

        expect(hotkeyMatches({ key: ' ', action: 'focusInput' }, new KeyboardEvent('keydown', { key: ' ' }))).toBe(
            false,
        )
        expect(
            hotkeyMatches(
                { key: 'v', shift: true, action: 'keiClipboard' },
                new KeyboardEvent('keydown', { key: 'V', shiftKey: true }),
            ),
        ).toBe(false)
    })

    it('does not match a disabled hotkey', () => {
        expect(
            hotkeyMatches(
                { key: 'g', ctrl: true, disabled: true, action: 'scrollToActiveChar' },
                new KeyboardEvent('keydown', { key: 'g', ctrlKey: true }),
            ),
        ).toBe(false)
    })
})

describe('isSupportedHotkey', () => {
    it('distinguishes supported actions from unknown database entries', () => {
        expect(isSupportedHotkey({ key: '?', action: 'unknownActionForTest' })).toBe(false)
        expect(isSupportedHotkey({ key: 'r', ctrl: true, alt: true, action: 'reroll' })).toBe(true)
    })
})

describe('application hotkeys', () => {
    beforeAll(() => {
        initHotkey()
    })

    function press(key: string, modifiers: KeyboardEventInit = {}, target: EventTarget = document) {
        const event = new KeyboardEvent('keydown', {
            key,
            bubbles: true,
            cancelable: true,
            ...modifiers,
        })
        target.dispatchEvent(event)
        return event
    }

    function configureHotkey(hotkey: Hotkey) {
        vi.mocked(getDatabase).mockReturnValue({ hotkeys: [hotkey] } as ReturnType<typeof getDatabase>)
    }

    function resetSidebarState() {
        selectCharacter(0)
        uiState.sideBarOpen = true
        uiState.settingsOpen = false
        uiState.botMakerMode = false
        uiState.sidebarDevTool = false
        QuickSettings.open = false
        QuickSettings.index = 1
    }

    it('opens the popup editor for the focused field', () => {
        configureHotkey({ key: 'k', ctrl: true, action: 'popupEditor' })
        const input = document.createElement('textarea')
        document.body.append(input)
        input.focus()
        const open = vi.fn()
        onPopupEditorRequest(open)(input)

        press('k', { ctrlKey: true }, input)
        expect(open).toHaveBeenCalledOnce()
    })

    it('dispatches Undo using its configured shortcut and respects disabling it', () => {
        const hotkey = { key: 'k', meta: true, action: 'undo', disabled: false }
        configureHotkey(hotkey)
        const toolbar = document.createElement('div')
        toolbar.setAttribute('aria-modal', 'true')
        toolbar.addEventListener('keydown', event => event.stopPropagation())
        const button = document.createElement('button')
        toolbar.append(button)
        document.body.append(toolbar)
        button.focus()
        expect(press('z', { ctrlKey: true }, button).defaultPrevented).toBe(false)
        expect(press(hotkey.key, { metaKey: true }, button).defaultPrevented).toBe(true)
        expect(undoLastAction).toHaveBeenCalledOnce()
        hotkey.disabled = true
        expect(press(hotkey.key, { metaKey: true }, button).defaultPrevented).toBe(false)
        expect(undoLastAction).toHaveBeenCalledOnce()
    })

    it('leaves native undo to text editors and ignores composition, repeats, and confirmations', () => {
        const hotkey = { key: 'k', ctrl: true, action: 'undo' }
        configureHotkey(hotkey)
        for (const tag of ['textarea', 'input', 'div']) {
            const field = document.createElement(tag)
            if (tag === 'div') {
                field.contentEditable = 'true'
                field.tabIndex = 0
            }
            document.body.append(field)
            field.focus()
            expect(press(hotkey.key, { ctrlKey: true }).defaultPrevented).toBe(false)
            field.remove()
        }
        expect(press(hotkey.key, { ctrlKey: true, isComposing: true }).defaultPrevented).toBe(false)
        expect(press(hotkey.key, { ctrlKey: true, repeat: true }).defaultPrevented).toBe(false)
        vi.mocked(doingAlert).mockReturnValueOnce(true)
        expect(press(hotkey.key, { ctrlKey: true }).defaultPrevented).toBe(false)
        vi.mocked(canUndo).mockReturnValueOnce(false)
        expect(press(hotkey.key, { ctrlKey: true }).defaultPrevented).toBe(false)
        expect(undoLastAction).not.toHaveBeenCalled()
    })

    it('routes Escape through the shared dialog close action', () => {
        const closeButton = document.createElement('button')
        closeButton.dataset.risuDialogClose = ''
        const close = vi.fn()
        closeButton.addEventListener('click', close)
        document.body.appendChild(closeButton)

        expect(requestEscapeAction()).toBe(true)
        expect(close).toHaveBeenCalledOnce()
        closeButton.remove()
        expect(requestEscapeAction()).toBe(false)
    })

    it('dismisses a field overlay, then blurs the input before closing its parent', () => {
        const layer = document.createElement('div')
        const input = document.createElement('input')
        const closeButton = document.createElement('button')
        closeButton.dataset.risuDialogClose = ''
        const close = vi.fn()
        const closeLayer = vi.fn()
        closeButton.addEventListener('click', close)
        layer.addEventListener('keydown', closeLayer)
        layer.append(input)
        document.body.append(layer, closeButton)
        input.focus()

        const dismissCompletion = vi.fn(() => true)
        const unregisterEscape = registerTextEntryEscapeHandler(input, dismissCompletion)
        expect(requestEscapeAction()).toBe(true)
        expect(dismissCompletion).toHaveBeenCalledOnce()
        expect(document.activeElement).toBe(input)
        expect(closeLayer).not.toHaveBeenCalled()
        expect(close).not.toHaveBeenCalled()
        unregisterEscape()

        expect(requestEscapeAction()).toBe(true)
        expect(document.activeElement).not.toBe(input)
        expect(closeLayer).not.toHaveBeenCalled()
        expect(close).not.toHaveBeenCalled()

        expect(requestEscapeAction()).toBe(true)
        expect(close).toHaveBeenCalledOnce()
    })

    it('leaves settings open while a modal handles Escape', () => {
        const modal = document.createElement('div')
        modal.setAttribute('aria-modal', 'true')
        modal.dataset.state = 'open'
        document.body.appendChild(modal)
        uiState.settingsOpen = true

        expect(press('Escape').defaultPrevented).toBe(true)
        expect(uiState.settingsOpen).toBe(true)
        uiState.settingsOpen = false
    })

    it('opens quick settings only from the character sidebar', () => {
        resetSidebarState()

        const chatEvent = press('q', { ctrlKey: true })
        expect(QuickSettings.open).toBe(false)
        expect(chatEvent.defaultPrevented).toBe(true)

        uiState.botMakerMode = true
        press('q', { ctrlKey: true })
        expect(QuickSettings.open).toBe(true)
        expect(QuickSettings.index).toBe(0)
    })

    it('toggles chat and character views while clearing nested character state', () => {
        resetSidebarState()

        press('q', { ctrlKey: true, altKey: true })
        expect(uiState.botMakerMode).toBe(true)

        QuickSettings.open = true
        uiState.sidebarDevTool = true
        press('q', { ctrlKey: true, altKey: true })
        expect(uiState.botMakerMode).toBe(false)
        expect(uiState.sidebarDevTool).toBe(false)
        expect(QuickSettings.open).toBe(false)
    })

    it('does not toggle a sidebar view when no character sidebar is available', () => {
        resetSidebarState()
        selectCharacter(-1)

        const event = press('q', { ctrlKey: true, altKey: true })
        expect(uiState.botMakerMode).toBe(false)
        expect(event.defaultPrevented).toBe(false)
    })
})

describe('getSidebarCharacterOrder', () => {
    it('uses root and folder placement instead of character names', () => {
        expect(
            getSidebarCharacterOrder({
                characters: [
                    { chaId: 'alpha' },
                    { chaId: 'beta' },
                    { chaId: 'gamma' },
                    { chaId: 'trashed', trashTime: 1 },
                ],
                characterOrder: ['gamma', { data: ['beta', 'missing', 'trashed'] }, 'alpha'],
            }),
        ).toEqual(['gamma', 'beta', 'alpha'])
    })
})

describe('findMostVisibleMessageAction', () => {
    function setRect(element: HTMLElement, rect: Pick<DOMRect, 'top' | 'right' | 'bottom' | 'left'>) {
        vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({
            ...rect,
            x: rect.left,
            y: rect.top,
            width: rect.right - rect.left,
            height: rect.bottom - rect.top,
            toJSON: () => ({}),
        })
    }

    it('selects the action in the message occupying the most viewport area', () => {
        const root = document.createElement('div')
        setRect(root, { top: 0, right: 100, bottom: 500, left: 0 })

        const messages = [
            { top: -100, bottom: 200 },
            { top: 200, bottom: 550 },
            { top: 450, bottom: 650 },
        ].map(bounds => {
            const message = document.createElement('div')
            message.dataset.chatIndex = '0'
            const action = document.createElement('button')
            action.className = 'target-action'
            message.appendChild(action)
            root.appendChild(message)
            setRect(message, { ...bounds, right: 100, left: 0 })
            return action
        })

        expect(findMostVisibleMessageAction(root, '.target-action')).toBe(messages[1])
    })

    it('prefers the lower message when visible areas are equal', () => {
        const root = document.createElement('div')
        setRect(root, { top: 0, right: 100, bottom: 500, left: 0 })

        const actions = [
            { top: 0, bottom: 250 },
            { top: 250, bottom: 500 },
        ].map((bounds, index) => {
            const message = document.createElement('div')
            message.dataset.chatIndex = String(index)
            const action = document.createElement('button')
            action.className = 'target-action'
            message.appendChild(action)
            root.appendChild(message)
            setRect(message, { ...bounds, right: 100, left: 0 })
            return action
        })

        expect(findMostVisibleMessageAction(root, '.target-action')).toBe(actions[1])
    })

    it('prefers the lowest fully visible message over larger partial messages', () => {
        const root = document.createElement('div')
        setRect(root, { top: 0, right: 100, bottom: 500, left: 0 })

        const actions = [
            { top: -200, bottom: 300 },
            { top: 320, bottom: 350 },
            { top: 400, bottom: 450 },
        ].map((bounds, index) => {
            const message = document.createElement('div')
            message.dataset.chatIndex = String(index)
            const action = document.createElement('button')
            action.className = 'target-action'
            message.appendChild(action)
            root.appendChild(message)
            setRect(message, { ...bounds, right: 100, left: 0 })
            return action
        })

        expect(findMostVisibleMessageAction(root, '.target-action')).toBe(actions[2])
    })
})
