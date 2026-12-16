import type { Database } from 'src/ts/storage/database.svelte'

export function chatWidthClass(width: Database['standardChatWidth']) {
    return width === 'full' ? 'max-w-full' : width === 'wide' ? 'max-w-6xl' : 'max-w-3xl'
}

let chatTime: Intl.DateTimeFormat | undefined
export function formatChatTime(time: number) {
    chatTime ??= new Intl.DateTimeFormat(undefined, {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        month: '2-digit',
        day: '2-digit',
        hour12: false,
    })
    return chatTime.format(time)
}

const toolbarObservers = new WeakMap<
    HTMLElement,
    {
        observer: IntersectionObserver
        toolbars: Map<Element, HTMLElement>
    }
>()

export function trackFloatingToolbar(node: HTMLElement) {
    const anchor = node.previousElementSibling
    const root = node.closest<HTMLElement>('.default-chat-screen')
    if (!anchor || !root || typeof IntersectionObserver === 'undefined') return
    let record = toolbarObservers.get(root)
    if (!record) {
        const toolbars = new Map<Element, HTMLElement>()
        const observer = new IntersectionObserver(
            entries => {
                let fallbackTop: number | undefined
                for (const entry of entries) {
                    const top = entry.rootBounds?.top ?? (fallbackTop ??= root.getBoundingClientRect().top)
                    const stuck = !entry.isIntersecting && entry.boundingClientRect.top <= top
                    toolbars.get(entry.target)?.classList.toggle('chat-toolbar-is-stuck', stuck)
                }
            },
            { root },
        )
        record = { observer, toolbars }
        toolbarObservers.set(root, record)
    }

    const { observer, toolbars } = record
    toolbars.set(anchor, node)
    observer.observe(anchor)
    return () => {
        observer.unobserve(anchor)
        toolbars.delete(anchor)
        if (!toolbars.size) {
            observer.disconnect()
            toolbarObservers.delete(root)
        }
    }
}
