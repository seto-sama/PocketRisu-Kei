import { getChatPage } from 'src/ts/storage/chatSelection.svelte'
import { DBState, selIdState } from '../stores.svelte'
import { parseKeyValue } from '../util'
import type { Chat } from '../storage/database.svelte'
import { getChatDatabase } from '../storage/chatPromptState.svelte'
import { resolveChatVar, setChatVarOf } from './chatVarCore'

export { setChatVarOf }

// The built-in parser uses ''. RapidCBS, Lua and triggers pass upstream's 'null'.
export function getChatVar(key: string, unset = ''): string {
  const selectedChar = selIdState.selId
  const char = DBState.db.characters[selectedChar]
  if (!char) return unset
  return getChatVarOf(char.chats[getChatPage(char)], key, char.defaultVariables, unset)
}

export function getChatVarOf(chat: Chat, key: string, defaults = '', unset = ''): string {
  const defaultVariables = () =>
    parseKeyValue(defaults).concat(parseKeyValue(getChatDatabase(chat).templateDefaultVariables))
  return resolveChatVar(chat, key, defaultVariables, unset)
}

export function setChatVar(key: string, value: string): void {
  const selectedChar = selIdState.selId
  const char = DBState.db.characters[selectedChar]
  const chat = char.chats[getChatPage(char)]
  setChatVarOf(chat, key, value)
}

export function getGlobalChatVar(key: string, unset = '', chat?: Chat): string {
  return getChatDatabase(chat).globalChatVariables[key] ?? unset
}
