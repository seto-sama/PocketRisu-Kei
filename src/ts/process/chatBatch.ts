import { get } from 'svelte/store'
import { getCurrentCharacter, getCurrentChat, getDatabase } from '../storage/database.svelte'
import { ensureMessageId } from '../storage/messageIdentity'
import { doingChat, sendChat } from './index.svelte'

export async function sendChatBatch(
    messages: readonly string[],
    { clear = false }: { clear?: boolean } = {},
): Promise<void> {
    const characterId = getCurrentCharacter()?.chaId
    const roomId = getCurrentChat()?.id
    if (!characterId || !roomId) return
    const generationTarget = { characterId, roomId }

    for (const text of [...messages]) {
        if (get(doingChat)) return
        const character = getDatabase().characters.find(item => item.chaId === characterId)
        const chat = character?.chats.find(item => item.id === roomId)
        if (!chat || chat._placeholder) return

        try {
            if (clear) chat.message = []
            chat.message.push(ensureMessageId({ role: 'user', data: text }))
            if (!await sendChat(-1, { generationTarget })) return
        } finally {
            doingChat.set(false)
        }
    }
}
