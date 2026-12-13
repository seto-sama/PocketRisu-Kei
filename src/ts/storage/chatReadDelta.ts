import { assertChatIdentity } from '../../../shared/chatShape.mjs'
import type { Chat, Message } from './database.svelte'

export type ChatSyncCursor = { revision: number, epoch: string }
export type ChatReadBaseline = { chat: Chat, sync?: ChatSyncCursor }
type ChatReadDelta = { chat: Omit<Chat, 'message'>, messages: Message[], messageIds?: string[] }

export function readChatSyncCursor(headers: Headers): ChatSyncCursor | undefined {
    const raw = headers.get('x-chat-sync-revision')
    const revision = raw === null ? NaN : Number(raw)
    const epoch = headers.get('x-chat-sync-epoch')
    return Number.isSafeInteger(revision) && revision >= 0 && epoch
        ? { revision, epoch } : undefined
}

/** Reconstruct only against the canonical read that supplied the cursor. */
export function applyChatReadDelta(base: ChatReadBaseline, delta: ChatReadDelta) {
    const messages = new Map([...base.chat.message, ...delta.messages].map(message => [message.chatId, message]))
    const chat = {
        ...delta.chat,
        message: delta.messageIds ? delta.messageIds.map(id => messages.get(id)) : base.chat.message,
    }
    assertChatIdentity(chat, base.chat.id)
    return chat
}
