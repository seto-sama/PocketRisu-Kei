import { ensureUniqueEntityIds } from '../id'
import { isChatStub } from './chatStub'
import type { character, Chat } from './chatTypes'

export function normalizeChatFields(chat: Partial<Chat>): Chat {
  if (!Array.isArray(chat.message)) chat.message = []
  if (typeof chat.note !== 'string') chat.note = ''
  if (typeof chat.name !== 'string') chat.name = ''
  if (!Array.isArray(chat.localLore)) chat.localLore = []
  return chat as Chat
}

export function normalizeChat(input: Partial<Chat>): Chat {
  const chat = normalizeChatFields(input)
  ensureUniqueEntityIds(chat.message, undefined, 'chatId')
  return chat
}

export function normalizeCharacterChats(character: character) {
  character.chats ??= []
  for (const chat of character.chats) {
    if (!isChatStub(chat)) normalizeChat(chat)
  }
}
