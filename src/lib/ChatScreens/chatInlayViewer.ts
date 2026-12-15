import type { Message } from 'src/ts/storage/database.svelte'
import { inlayTokenRegex, INLAY_VIEWER_ID_ATTRIBUTE } from 'src/ts/util/inlayTokens'

export type ChatInlayViewerEntry = {
    id: string
    messageIndex: number
    occurrence: number
}

export function getInlayViewerTarget(target: EventTarget | null): ChatInlayViewerEntry | null {
    if (!(target instanceof HTMLImageElement)) return null
    const selector = `[${INLAY_VIEWER_ID_ATTRIBUTE}]`
    const container = target.closest(selector)
    const chat = target.closest<HTMLElement>('[data-chat-index]')
    const id = container?.getAttribute(INLAY_VIEWER_ID_ATTRIBUTE)
    const messageIndex = Number(chat?.dataset.chatIndex)
    if (!chat || !id || !Number.isInteger(messageIndex)) return null
    let occurrence = 0
    for (const element of chat.querySelectorAll(selector)) {
        if (element === container) return { id, messageIndex, occurrence }
        if (element.getAttribute(INLAY_VIEWER_ID_ATTRIBUTE) === id) occurrence++
    }
    return null
}

export function collectChatInlayViewerEntries(
    firstMessage: string,
    messages: readonly Message[],
): ChatInlayViewerEntry[] {
    const entries: ChatInlayViewerEntry[] = []
    const occurrences = new Map<string, number>()
    function collect(source: string, messageIndex: number) {
        occurrences.clear()
        for (const match of source.matchAll(inlayTokenRegex)) {
            const id = match[2]
            if (!id) continue
            const occurrence = occurrences.get(id) ?? 0
            occurrences.set(id, occurrence + 1)
            entries.push({ id, messageIndex, occurrence })
        }
    }
    collect(firstMessage, -1)
    messages.forEach((message, index) => collect(message.data, index))
    return entries
}

export function removeChatInlayOccurrence(
    source: string,
    target: Pick<ChatInlayViewerEntry, 'id' | 'occurrence'>,
): string {
    let occurrence = 0
    return source.replace(inlayTokenRegex, (token, _kind: string, id: string) => {
        if (id !== target.id) return token
        if (occurrence++ !== target.occurrence) return token
        return ''
    })
}
