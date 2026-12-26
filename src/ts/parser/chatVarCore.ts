import type { Chat } from '../storage/database.svelte'

type VariableChat = Pick<Chat, 'scriptstate'>

// Unset variables read 'null', as in RisuAI.
export function resolveChatVar(
  chat: VariableChat,
  key: string,
  defaults: () => [string, string][],
  unset = 'null',
): string {
  const state = chat.scriptstate?.['$' + key]
  if (state !== undefined && state !== null) return state.toString()
  return defaults().find(([name]) => name === key)?.[1] ?? unset
}

/** Undefined removes the variable so its default applies again; returns whether it changed. */
export function setChatVarOf(chat: VariableChat, key: string, value: string | undefined): boolean {
  chat.scriptstate ??= {}
  if (chat.scriptstate['$' + key] === value) return false
  if (value === undefined) delete chat.scriptstate['$' + key]
  else chat.scriptstate['$' + key] = value
  return true
}
