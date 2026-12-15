// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import type { Message } from 'src/ts/storage/database.svelte'
import { collectChatInlayViewerEntries, getInlayViewerTarget, removeChatInlayOccurrence } from './chatInlayViewer'

describe('chat inlay viewer references', () => {
    it('collects first-message and message occurrences in display order', () => {
        const messages = [
            { role: 'user', data: '{{inlayed::same}} text {{inlay::same}}' },
            { role: 'char', data: '{{inlayeddata::other}}' },
        ] satisfies Message[]

        expect(collectChatInlayViewerEntries('{{inlayed::first}}', messages)).toEqual([
            { id: 'first', messageIndex: -1, occurrence: 0 },
            { id: 'same', messageIndex: 0, occurrence: 0 },
            { id: 'same', messageIndex: 0, occurrence: 1 },
            { id: 'other', messageIndex: 1, occurrence: 0 },
        ])
    })

    it('maps the clicked image to its own occurrence even with other assets between copies', () => {
        const chat = document.createElement('div')
        chat.dataset.chatIndex = '3'
        chat.innerHTML =
            '<span data-inlay-viewer-id="same"><img></span><img data-inlay-viewer-id="other"><img data-inlay-viewer-id="same">'
        const target = getInlayViewerTarget(chat.lastElementChild)
        expect(target?.messageIndex).toBe(3)
        const source = '{{inlayed::same}} {{inlay::other}} {{inlay::same}}'
        expect(removeChatInlayOccurrence(source, target!)).toBe('{{inlayed::same}} {{inlay::other}} ')
    })
})
