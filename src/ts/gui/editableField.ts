import type { Attachment } from 'svelte/attachments'
import { popUpEditorStore } from '../stores.svelte'

export const POPUP_EDITOR_REQUEST_EVENT = 'pocketrisu:popup-editor-request'

export function textInputOf(element: Element | null): HTMLTextAreaElement | HTMLInputElement | null {
    if (element instanceof HTMLTextAreaElement) return element
    if (element instanceof HTMLInputElement && ['text', 'search', 'url', 'tel', 'email', ''].includes(element.type)) return element
    return null
}

function writable(element: HTMLElement | null): HTMLElement | null {
    const input = textInputOf(element)
    if (input) return input.readOnly || input.disabled ? null : input
    return element?.isContentEditable ? element : null
}

export function focusedEditableField(): HTMLElement | null {
    return writable(document.activeElement as HTMLElement | null)
}

// A touch target can remain editable after the mobile keyboard closes.
export function editableFieldFor(target: EventTarget | null): HTMLElement | null {
    const touched = target instanceof Element
        ? target.closest<HTMLElement>('textarea, input, [contenteditable]')
        : null
    return focusedEditableField() ?? writable(touched)
}

export function captureClipboardTarget(
    element: HTMLElement | null,
    input = textInputOf(element),
): ((text: string | null) => void) | null {
    if (!element || (input ? input.disabled || input.readOnly : !element.isContentEditable)) return null
    const document = element.ownerDocument
    const start = input?.selectionStart ?? null
    const end = input?.selectionEnd ?? null
    const selection = document.getSelection()
    const range = !input && selection?.rangeCount && element.contains(selection.anchorNode)
        ? selection.getRangeAt(0).cloneRange() : null

    return text => {
        if (!element.isConnected) return
        element.focus({ preventScroll: true })
        if (input && start !== null) input.setSelectionRange(start, end ?? start)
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

/** Returns true when the field's owner handles the request. */
export function requestPopupEditor(field: HTMLElement | null): boolean {
    const editable = writable(field)
    if (!editable || popUpEditorStore.open) return false
    return !editable.dispatchEvent(new CustomEvent(POPUP_EDITOR_REQUEST_EVENT, { cancelable: true }))
}

export function onPopupEditorRequest(open: () => void): Attachment<HTMLElement> {
    return (field) => {
        const handle = (event: Event) => {
            event.preventDefault()
            open()
        }
        field.addEventListener(POPUP_EDITOR_REQUEST_EVENT, handle)
        return () => field.removeEventListener(POPUP_EDITOR_REQUEST_EVENT, handle)
    }
}
