import { getChatPage } from 'src/ts/storage/chatSelection.svelte'
import { DBState, selIdState } from '../stores.svelte'
import { parseKeyValue } from '../util'
import type { Chat } from '../storage/database.svelte'
import { resolveChatVar, setChatVarOf } from './chatVarCore'

export { setChatVarOf }

export function getChatVar(key: string): string {
  const selectedChar = selIdState.selId
  const char = DBState.db.characters[selectedChar]
  if (!char) return ''
  return getChatVarOf(char.chats[getChatPage(char)], key, char.defaultVariables)
}

// CBS renders an unset variable as ''; Lua and triggers read upstream's 'null' (pass unset = 'null').
export function getChatVarOf(chat: Chat, key: string, defaults = '', unset = ''): string {
  const defaultVariables = () => parseKeyValue(defaults).concat(parseKeyValue(DBState.db.templateDefaultVariables))
  return resolveChatVar(chat, key, defaultVariables, unset)
}

export function setChatVar(key: string, value: string): void {
  const selectedChar = selIdState.selId
  const char = DBState.db.characters[selectedChar]
  const chat = char.chats[getChatPage(char)]
  setChatVarOf(chat, key, value)
}

export function getGlobalChatVar(key: string, unset = ''): string {
  return DBState.db.globalChatVariables[key] ?? unset
}
