import type { Chat } from '../storage/database.svelte'
import { ToolError } from './toolError'

export const isLoaded = (chat: Chat | undefined) => !!chat && !chat._placeholder

// Room data must wait for the room's reply, like message edits do.
export const isBusy = (chat: Chat | undefined) => !isLoaded(chat) || !!chat.isStreaming

export function loadedRoom(chat: Chat | undefined) {
  if (!isLoaded(chat)) throw new ToolError('Open a loaded room')
  return chat
}
