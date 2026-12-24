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

import { hotkeyMatches, type Hotkey } from './defaulthotkeys'
import { bindPersonaToCurrentChat, bindPromptPresetToCurrentChat } from './chatBindings'
import { findMostVisibleMessageAction, initHotkey, runHotkeyAction } from './hotkey'
import { registerTextEntryEscapeHandler, requestEscapeAction } from './gui/escapeKey'
import { canUndo, undoLastAction } from './undo'
import { doingAlert } from './alert.svelte'
import { getCurrentChat, getDatabase, type Chat, type Database } from './storage/database.svelte'
import { overlayState, uiState } from './stores.svelte'

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.mocked(getDatabase).mockReturnValue({} as ReturnType<typeof getDatabase>)
})

describe('hotkeyMatches', () => {
  it('requires an exact, case-insensitive modifier match', () => {
    const hotkey = { key: 'R', ctrl: true, alt: true, action: 'reroll' }
    expect(hotkeyMatches(hotkey, new KeyboardEvent('keydown', { key: 'r', ctrlKey: true, altKey: true }))).toBe(true)
    expect(
      hotkeyMatches(hotkey, new KeyboardEvent('keydown', { key: 'r', ctrlKey: true, altKey: true, shiftKey: true })),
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
    expect(hotkeyMatches({ key: ' ', action: 'focusInput' }, new KeyboardEvent('keydown', { key: ' ' }))).toBe(false)
    expect(
      hotkeyMatches(
        { key: 'v', shift: true, action: 'keiClipboard' },
        new KeyboardEvent('keydown', { key: 'V', shiftKey: true }),
      ),
    ).toBe(false)
  })
})

describe('binding hotkeys', () => {
  it.each([true, false])('bind to the chat only with chat bindings enabled=%s', enabled => {
    vi.mocked(getDatabase).mockReturnValue({ showPresetInSidebar: enabled, showPersonaInSidebar: enabled } as Database)
    vi.mocked(getCurrentChat)
      .mockReturnValueOnce({} as Chat)
      .mockReturnValueOnce({} as Chat)
    runHotkeyAction('presets', null)
    runHotkeyAction('persona', null)
    expect(overlayState.presetSelectCallback).toBe(enabled ? bindPromptPresetToCurrentChat : null)
    expect(overlayState.personaSelectCallback).toBe(enabled ? bindPersonaToCurrentChat : null)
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

  it.each([
    {
      rule: 'largest visible area',
      bounds: [
        [-100, 200],
        [200, 550],
        [450, 650],
      ],
      selected: 1,
    },
    {
      rule: 'lower message on a tie',
      bounds: [
        [0, 250],
        [250, 500],
      ],
      selected: 1,
    },
    {
      rule: 'lowest fully visible message before partial ones',
      bounds: [
        [-200, 300],
        [320, 350],
        [400, 450],
      ],
      selected: 2,
    },
  ])('selects the action by $rule', ({ bounds, selected }) => {
    const root = document.createElement('div')
    setRect(root, { top: 0, right: 100, bottom: 500, left: 0 })
    const actions = bounds.map(([top, bottom], index) => {
      const message = document.createElement('div')
      message.dataset.chatIndex = String(index)
      const action = document.createElement('button')
      action.className = 'target-action'
      message.appendChild(action)
      root.appendChild(message)
      setRect(message, { top, bottom, right: 100, left: 0 })
      return action
    })
    expect(findMostVisibleMessageAction(root, '.target-action')).toBe(actions[selected])
  })
})
