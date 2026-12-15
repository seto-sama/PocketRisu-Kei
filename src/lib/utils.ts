import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
    return twMerge(clsx(inputs))
}

const INTERACTIVE_ELEMENT_SELECTOR = [
    'button',
    'a[href]',
    'input',
    'select',
    'textarea',
    'label',
    '[role="button"]',
    '[role="checkbox"]',
    '[role="menuitem"]',
    '[contenteditable="true"]',
].join(', ')

export function isEventFromInteractiveChild(event: Event): boolean {
    const { currentTarget, target } = event
    if (!(currentTarget instanceof Element) || !(target instanceof Element) || target === currentTarget) {
        return false
    }

    const interactiveElement = target.closest(INTERACTIVE_ELEMENT_SELECTOR)
    return (
        interactiveElement !== null &&
        interactiveElement !== currentTarget &&
        currentTarget.contains(interactiveElement)
    )
}

// With sameControl, focus moves to the matching button of the next row, for rows that can't take focus themselves.
export function focusAdjacentRow(
    event: KeyboardEvent,
    rowSelector: string,
    { sameControl = false } = {},
): HTMLElement | null {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    const { currentTarget, target } = event
    if (!step || !(currentTarget instanceof Element) || !(target instanceof Element)) return null
    if (target.closest('input, textarea, select, [contenteditable="true"]')) return null
    const row = target.closest<HTMLElement>(rowSelector)
    if (!row || !currentTarget.contains(row)) return null
    // Folded folder rows stay in the DOM but can't take focus.
    const rows = Array.from(currentTarget.querySelectorAll<HTMLElement>(rowSelector)).filter(
        candidate => candidate === row || candidate.checkVisibility?.() !== false,
    )
    const next = rows[rows.indexOf(row) + step]
    if (!next) return null
    event.preventDefault()
    const controls = (element: HTMLElement) => Array.from(element.querySelectorAll<HTMLElement>('button, a[href]'))
    const column = sameControl ? controls(row).findIndex(control => control.contains(target)) : -1
    ;(controls(next)[column] ?? next).focus()
    return next
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type WithoutChild<T> = T extends { child?: any } ? Omit<T, 'child'> : T
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type WithoutChildren<T> = T extends { children?: any } ? Omit<T, 'children'> : T
export type WithoutChildrenOrChild<T> = WithoutChildren<WithoutChild<T>>
export type WithElementRef<T, U extends HTMLElement = HTMLElement> = T & { ref?: U | null }
