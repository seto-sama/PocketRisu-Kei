import { hotkeyMatches, type Hotkey } from '../defaulthotkeys'
import { installMultiFingerTap } from './multiFingerTap'

export type ClipboardTarget = ((text: string | null) => void) | null

interface InputActions {
  capture?: boolean
  signal?: AbortSignal
  clipboardEnabled: () => boolean
  copy: (text: string) => void
  paste: (osText: string) => string | null | Promise<string | null>
  hotkeys: () => Hotkey[]
  tap: (fingers: number) => string | undefined
  run: (action: string, target: EventTarget | null, input: KeyboardEvent | number) => boolean
}

// The sandbox runs this same function from its source, with its own window and document.
export function createInputHandlers(matches: typeof hotkeyMatches, installTap: typeof installMultiFingerTap) {
  function textInputOf(element: Element | null): HTMLTextAreaElement | HTMLInputElement | null {
    if (element instanceof HTMLTextAreaElement) return element
    if (element instanceof HTMLInputElement && ['text', 'search', 'url', 'tel', 'email'].includes(element.type)) {
      return element
    }
    return null
  }

  function writable(element: HTMLElement | null): HTMLElement | null {
    const input = textInputOf(element)
    if (input) return input.readOnly || input.disabled ? null : input
    return element?.isContentEditable ? element : null
  }

  function editableFieldFor(target?: EventTarget | null): HTMLElement | null {
    const focused = writable(document.activeElement as HTMLElement | null)
    // A touch target can remain editable after the mobile keyboard closes.
    if (focused || !(target instanceof Element)) return focused
    return writable(target.closest<HTMLElement>('textarea, input, [contenteditable]'))
  }

  function selectedText(): string {
    const input = textInputOf(document.activeElement)
    if (!input) return window.getSelection()?.toString() ?? ''
    return input.value.slice(input.selectionStart ?? 0, input.selectionEnd ?? 0)
  }

  function captureClipboardTarget(element: HTMLElement | null): ClipboardTarget {
    if (!element) return null
    const input = textInputOf(element)
    const start = input?.selectionStart
    const end = input?.selectionEnd
    const selection = document.getSelection()
    const range =
      !input && selection?.rangeCount && element.contains(selection.anchorNode)
        ? selection.getRangeAt(0).cloneRange()
        : null
    return text => {
      if (!element.isConnected) return
      element.focus({ preventScroll: true })
      if (start != null) input.setSelectionRange(start, end)
      if (range) {
        selection!.removeAllRanges()
        selection!.addRange(range)
      }
      if (text === null) return
      if (!input) {
        const clipboardData = new DataTransfer()
        clipboardData.setData('text/plain', text)
        const paste = new ClipboardEvent('paste', { bubbles: true, cancelable: true })
        // Firefox discards clipboardData passed to the ClipboardEvent constructor.
        Object.defineProperty(paste, 'clipboardData', { value: clipboardData })
        if (!element.dispatchEvent(paste)) return
      }
      if (document.execCommand('insertText', false, text) || !input) return
      const from = input.selectionStart ?? input.value.length
      input.setRangeText(text, from, input.selectionEnd ?? from, 'end')
      input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste', data: text }))
    }
  }

  function installInputHandlers(actions: InputActions) {
    const { capture, signal } = actions
    function copy(event: ClipboardEvent) {
      if (!event.isTrusted || !event.clipboardData || !actions.clipboardEnabled()) return
      const text = event.defaultPrevented ? event.clipboardData.getData('text/plain') : selectedText()
      if (!text) return
      // Keep editor-supplied transfers off the OS clipboard too.
      if (event.defaultPrevented) event.clipboardData.clearData()
      else {
        event.preventDefault()
        if (event.type === 'cut' && editableFieldFor()) document.execCommand('delete')
      }
      actions.copy(text)
    }

    async function paste(event: ClipboardEvent) {
      // Let the synthetic paste reach the editor without intercepting it again.
      if (!event.isTrusted || !actions.clipboardEnabled()) return
      const data = event.clipboardData
      if (data && Array.from(data.items).some(item => item.kind === 'file')) return
      const field = editableFieldFor()
      if (!field) return
      const osText = data?.getData('text/plain') ?? ''
      const result = actions.paste(osText)
      if (result === null) return
      event.preventDefault()
      event.stopImmediatePropagation()
      const apply = captureClipboardTarget(field)
      const text = typeof result === 'string' ? result : ((await result) ?? osText)
      if (text && editableFieldFor() === field) apply(text)
    }

    function keydown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || (capture && (!event.isTrusted || event.repeat))) return
      for (const hotkey of actions.hotkeys()) {
        // Keyboard Undo runs during capture.
        if (hotkey.action === 'undo' || !matches(hotkey, event)) continue
        if (!actions.run(hotkey.action, event.target, event)) continue
        event.preventDefault()
        if (capture) event.stopImmediatePropagation()
        else event.stopPropagation()
        return
      }
    }

    window.addEventListener('copy', copy, { signal })
    window.addEventListener('cut', copy, { signal })
    window.addEventListener('paste', paste, { signal, capture: true })
    if (capture) window.addEventListener('keydown', keydown, { capture, signal })
    else document.addEventListener('keydown', keydown, { signal })
    installTap((fingers, target) => {
      const action = actions.tap(fingers)
      return !!action && actions.run(action, target, fingers)
    }, signal)
  }

  return { installInputHandlers, selectedText, editableFieldFor, captureClipboardTarget }
}

export const { installInputHandlers, selectedText, editableFieldFor, captureClipboardTarget } = createInputHandlers(
  hotkeyMatches,
  installMultiFingerTap,
)
