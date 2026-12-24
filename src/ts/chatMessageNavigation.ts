import { getChatPage, setChatPage } from 'src/ts/storage/chatSelection.svelte'
import { changeChar } from './characters'
import { changeChatTo } from './globalApi.svelte'
import { ensureChatHydrated } from './storage/chatStorage'
import type { BookmarkTarget } from './bookmarks/bookmarkTypes'
import type { MessageExcerpt, MessageSearchHit } from './storage/nodeStorage'
import { DBState, messageScroll, selIdState } from './stores.svelte'

export interface ChatMessageNavigationTarget {
  characterId: string
  chatIndex: number
  messageIndex: number | null
  messageId?: string
  exact?: boolean
  excerpt?: MessageExcerpt
}

export function navigateToChatMessage(target: ChatMessageNavigationTarget): boolean {
  const character = DBState.db.characters.find(character => character.chaId === target.characterId)
  const chat = character?.chats?.[target.chatIndex]
  if (!character?.chaId || character.trashTime || !chat?.id) return false
  if (target.messageIndex !== null && target.messageIndex >= 0) {
    messageScroll.target = {
      index: target.messageIndex,
      exact: target.exact,
      excerpt: target.excerpt,
      characterId: character.chaId,
      chatId: chat.id,
      messageId: target.messageId ?? chat.message?.[target.messageIndex]?.chatId,
    }
  } else {
    messageScroll.target = null
  }
  if (DBState.db.characters[selIdState.selId]?.chaId !== character.chaId) {
    // Set selection first so changeChar hydrates only the destination room.
    setChatPage(character, target.chatIndex)
    changeChar(character.chaId)
  } else if (getChatPage(character) !== target.chatIndex) changeChatTo(target.chatIndex)
  return true
}

export async function navigateToStoredMessage(target: BookmarkTarget | MessageSearchHit) {
  const { characterId, chatId, messageId } = target
  const character = DBState.db.characters.find(card => card.chaId === characterId && !card.trashTime)
  if (!character) return false
  const chatIndex = character.chats.findIndex(chat => chat.id === chatId)
  if (chatIndex < 0) return false
  const chat = await ensureChatHydrated(character, chatIndex)
  const messageIndex = chat?.message.findIndex(message => message.chatId === messageId) ?? -1
  if (messageIndex < 0) return false
  return navigateToChatMessage({
    characterId,
    chatIndex,
    messageIndex,
    messageId,
    excerpt: 'match' in target ? target : undefined,
  })
}
