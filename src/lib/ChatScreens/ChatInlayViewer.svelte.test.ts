// @vitest-environment happy-dom
import { mount, unmount } from 'svelte'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { character, Chat, Message } from 'src/ts/storage/database.svelte'
import { language } from 'src/lang'
import { removeActiveSwipe } from 'src/ts/storage/messageSwipes'
import ChatInlayViewer from './ChatInlayViewer.svelte'

vi.mock('src/ts/process/files/inlays', () => ({
    getInlayAssetUrl: (id: string) => '/' + id,
    getInlayExplorerItemsBatch: async () => ({
        first: { id: 'first', type: 'image' },
        audio: { id: 'audio', type: 'audio' },
        second: { id: 'second', type: 'image' },
    }),
}))
vi.mock('../UI/inlayViewerActions', () => ({ copyInlayReference: vi.fn(), downloadInlayAsset: vi.fn() }))
vi.mock('src/ts/stores.svelte', () => ({ invalidateChatMessageRender: vi.fn() }))
vi.mock('src/ts/chatUndo', () => ({
    deleteSwipeWithUndo: (_owner: character, _chat: Chat, message: Message) => removeActiveSwipe(message),
    editMessageWithUndo: (_owner: character, _chat: Chat, message: Message, next: string) => {
        message.data = next
    },
}))

function openViewer(message: Message, firstMessage = '') {
    const component = mount(ChatInlayViewer, {
        target: document.body,
        props: {
            target: { id: 'second', messageIndex: 0, occurrence: 0 },
            firstMessage,
            owner: {} as character,
            chat: { message: [message] } as Chat,
            onClose: vi.fn(),
        },
    })
    onTestFinished(() => unmount(component))
}

const image = () => document.querySelector('img')?.alt
const press = (key: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }))

it('skips audio and preserves message text when deleting an image', async () => {
    const message: Message = { role: 'char', data: '{{inlay::audio}}text{{inlay::second}}' }
    openViewer(message, '{{inlay::first}}')
    const deleteButton = () => document.querySelector<HTMLButtonElement>(`button[aria-label="${language.delete}"]`)
    await expect.poll(deleteButton).not.toBeNull()
    press('ArrowLeft')
    await expect.poll(image).toBe('first')
    expect(deleteButton()).toBeNull()
    press('ArrowRight')
    await expect.poll(image).toBe('second')
    deleteButton()!.click()
    await expect.poll(image).toBe('first')
    expect(message.data).toBe('{{inlay::audio}}text')
})

it('shows the remaining swipe when the deleted image was the only content', async () => {
    const data = '  {{inlayed::second}}\n'
    const message: Message = { role: 'char', data, swipes: ['{{inlay::first}}', data], swipeId: 1 }
    openViewer(message)
    await expect.poll(image).toBe('second')
    press('Delete')
    await expect.poll(image).toBe('first')
    expect(message.data).toBe('{{inlay::first}}')
})
