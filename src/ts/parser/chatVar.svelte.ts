import { getChatPage } from 'src/ts/storage/chatSelection.svelte'
import { DBState, selIdState } from '../stores.svelte'
import { parseKeyValue } from '../util'
import type { Chat } from '../storage/database.svelte'
import { getChatDatabase } from '../storage/chatPromptState.svelte'
import { resolveChatVar, setChatVarOf } from './chatVarCore'

export { setChatVarOf }

export function getChatVar(key: string): string {
  const selectedChar = selIdState.selId
  const char = DBState.db.characters[selectedChar]
  if (!char) return 'null'
  return getChatVarOf(char.chats[getChatPage(char)], key, char.defaultVariables)
}

export function getChatVarOf(chat: Chat, key: string, defaults = ''): string {
  const defaultVariables = () =>
    parseKeyValue(defaults).concat(parseKeyValue(getChatDatabase(chat).templateDefaultVariables))
  return resolveChatVar(chat, key, defaultVariables)
}

export function setChatVar(key: string, value: string): void {
  const selectedChar = selIdState.selId
  const char = DBState.db.characters[selectedChar]
  const chat = char.chats[getChatPage(char)]
  setChatVarOf(chat, key, value)
}

export function getGlobalChatVar(key: string, chat?: Chat): string {
  return getChatDatabase(chat).globalChatVariables[key] ?? 'null'
}
