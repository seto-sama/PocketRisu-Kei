const TEXT_INPUT_TYPES = new Set(['text', 'search', 'email', 'url', 'tel', 'password', 'number'])
const textEntryEscapeHandlers = new WeakMap<HTMLElement, () => boolean>()

export function registerTextEntryEscapeHandler(element: HTMLElement, handler: () => boolean): () => void {
    textEntryEscapeHandlers.set(element, handler)
    return () => { textEntryEscapeHandlers.delete(element) }
}

export function handleTextEntryEscape(element: HTMLElement): boolean {
    return textEntryEscapeHandlers.get(element)?.() ?? false
}

// Only an Escape not consumed via preventDefault() may fall through to navigation.
export function requestEscapeAction(): boolean {
    const event = new KeyboardEvent('keydown', {
        key: 'Escape',
        code: 'Escape',
        bubbles: true,
        cancelable: true,
    })
    const target = document.activeElement instanceof HTMLElement
        ? document.activeElement
        : document.body
    return !target.dispatchEvent(event)
}

export function isTextEntryElement(element: Element | null): element is HTMLElement {
    if (!(element instanceof HTMLElement)) return false
    if (element instanceof HTMLTextAreaElement || element.isContentEditable) return true
    if (!(element instanceof HTMLInputElement)) return false
    return TEXT_INPUT_TYPES.has(element.type)
}

export function requestDialogCloseAction(scope: ParentNode = document): boolean {
    const actions = scope.querySelectorAll<HTMLButtonElement>('[data-risu-dialog-close]')
    // Portaled layers follow their parents, so search backward for the topmost usable action.
    for (let index = actions.length - 1; index >= 0; index--) {
        const action = actions[index]
        if (action.disabled || action.closest('[hidden], [inert], [aria-hidden="true"], [data-state="closed"]')) continue
        action.click()
        return true
    }
    return false
}
