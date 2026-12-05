import { navigateToChatMessage } from '../chatMessageNavigation'
import { ensureChatHydrated } from '../storage/chatStorage'
import type { Database } from '../storage/database.svelte'
import { DBState } from '../stores.svelte'
import type { GlobalBookmarkEntry } from './bookmarkTypes'

type BookmarkLocation = Pick<GlobalBookmarkEntry, 'characterId' | 'chatId' | 'messageId'>

function locateBookmark(db: Database, target: BookmarkLocation) {
    const character = db.characters.find(character => character?.chaId === target.characterId && !character.trashTime)
    if (!character) return null
    const chatIndex = character.chats.findIndex(chat => chat?.id === target.chatId)
    if (chatIndex < 0) return null
    return { character, chatIndex }
}

export async function navigateToBookmark(target: BookmarkLocation): Promise<boolean> {
    const location = locateBookmark(DBState.db, target)
    if (!location) return false
    const chat = await ensureChatHydrated(location.character, location.chatIndex)
    if (!chat) return false
    const messageIndex = chat.message.findIndex(message => message?.chatId === target.messageId)
    if (messageIndex < 0) return false

    return navigateToChatMessage({
        characterId: target.characterId,
        chatIndex: location.chatIndex,
        messageIndex,
        messageId: target.messageId,
        exact: false,
    })
}
