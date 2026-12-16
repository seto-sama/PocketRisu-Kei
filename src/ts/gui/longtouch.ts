import type { Attachment } from 'svelte/attachments'

export const LONG_PRESS_OWNER = '[data-context-action], [data-context-menu-trigger]'

interface LongPressOptions {
    pointerTypes?: readonly string[]
    preventClick?: boolean
    shouldStart?: (event: PointerEvent) => boolean
}

export const longpress =
    (
        callback: (event: MouseEvent) => void,
        { pointerTypes = ['mouse'], preventClick = false, shouldStart }: LongPressOptions = {},
    ): Attachment<HTMLElement> =>
    node => {
        const doc = node.ownerDocument
        let timeout: ReturnType<typeof setTimeout> | undefined
        let pointerId: number | undefined
        let startX = 0
        let startY = 0
        let suppressClick = false

        function cancel() {
            clearTimeout(timeout)
            timeout = undefined
            pointerId = undefined
            doc.removeEventListener('pointermove', handleMove, true)
            doc.removeEventListener('pointerup', handleEnd, true)
            doc.removeEventListener('pointercancel', handleEnd, true)
            doc.removeEventListener('scroll', cancel, true)
        }

        function handleMove(event: PointerEvent) {
            if (event.pointerId === pointerId && Math.hypot(event.clientX - startX, event.clientY - startY) > 10)
                cancel()
        }

        function handleEnd(event: PointerEvent) {
            if (event.pointerId !== pointerId) return
            // Touch menu triggers can activate on pointerup before click.
            if (preventClick && suppressClick && event.type === 'pointerup') {
                event.preventDefault()
                event.stopImmediatePropagation()
            }
            cancel()
        }

        function handlePointerDown(event: PointerEvent) {
            cancel()
            suppressClick = false
            if (
                event.button !== 0 ||
                !pointerTypes.includes(event.pointerType) ||
                node.matches(':disabled, [aria-disabled="true"]') ||
                (shouldStart && !shouldStart(event))
            )
                return
            pointerId = event.pointerId
            startX = event.clientX
            startY = event.clientY
            doc.addEventListener('pointermove', handleMove, true)
            doc.addEventListener('pointerup', handleEnd, true)
            doc.addEventListener('pointercancel', handleEnd, true)
            doc.addEventListener('scroll', cancel, true)
            timeout = setTimeout(() => {
                suppressClick = true
                callback(event)
            }, 500)
        }

        function handleClick(event: MouseEvent) {
            if (!suppressClick || event.detail === 0) return
            event.preventDefault()
            event.stopImmediatePropagation()
            suppressClick = false
        }

        function handleContextMenu(event: MouseEvent) {
            if (pointerId === undefined && !suppressClick) return
            event.preventDefault()
            event.stopPropagation()
        }

        node.addEventListener('pointerdown', handlePointerDown, true)
        if (preventClick) {
            node.addEventListener('click', handleClick, true)
            node.addEventListener('contextmenu', handleContextMenu)
        }
        return () => {
            cancel()
            node.removeEventListener('pointerdown', handlePointerDown, true)
            node.removeEventListener('click', handleClick, true)
            node.removeEventListener('contextmenu', handleContextMenu)
        }
    }

// Supply touch and pen long-presses where the browser may not fire contextmenu.
export const contextAction =
    (callback: (event: MouseEvent) => void): Attachment<HTMLElement> =>
    node => {
        // Only the innermost context action owns a touch or pen press.
        const stopLongPress = longpress(callback, {
            pointerTypes: ['touch', 'pen'],
            preventClick: true,
            shouldStart: event => event.target instanceof Element && event.target.closest(LONG_PRESS_OWNER) === node,
        })(node)
        function handleContextMenu(event: MouseEvent) {
            if (!event.defaultPrevented) callback(event)
        }
        node.setAttribute('data-context-action', '')
        node.addEventListener('contextmenu', handleContextMenu)
        return () => {
            if (stopLongPress) stopLongPress()
            node.removeEventListener('contextmenu', handleContextMenu)
            node.removeAttribute('data-context-action')
        }
    }
