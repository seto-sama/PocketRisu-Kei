import { bookmarkState } from '../bookmarks/bookmarkService.svelte'
import { deleteMessages, editMessageWithUndo } from '../chatUndo'
import {
  changeToPreset,
  getCurrentCharacter,
  getCurrentChat,
  getDatabase,
  getToggleTemplate,
} from '../storage/database.svelte'
import { ToolError } from './toolError'
import type { Context, Proposal } from './types'

// The card and room that tools and proposals work on, wherever the user has moved since.
export type Target = { characterId: string; roomId?: string }

export const isOpenRoom = ({ characterId, roomId }: Target) =>
  characterId === getCurrentCharacter()?.chaId && roomId === getCurrentChat()?.id

export function findCard(characterId: string) {
  const open = getCurrentCharacter()
  return open?.chaId === characterId ? open : getDatabase().characters.find(card => card.chaId === characterId)
}

export function targetName({ characterId, roomId, scope }: Proposal['at']) {
  const card = scope && findCard(characterId)
  const room = scope === 'room' && card?.chats.find(chat => chat.id === roomId)
  return [card?.name, room && room.name].filter(Boolean).join(' · ')
}

// Only rooms the user opened are loaded, so another one may have to be loaded first.
export async function loadRoom({ characterId, roomId }: Target) {
  const card = findCard(characterId)
  const index = card?.chats.findIndex(room => room.id === roomId) ?? -1
  if (!card?.chats[index]?._placeholder) return
  const { ensureChatHydrated } = await import('../storage/chatStorage')
  await ensureChatHydrated(card, index)
}

// Messages are only reachable from API sessions, which are not masked.
export async function createContext(target: Target, withMessages: boolean) {
  const [{ listSettings }, { assetChecker }, { createMessageTranslations }] = await Promise.all([
    import('./settingsAccess'),
    import('./runtimeTools'),
    import('./messageTranslations'),
  ])
  const translations = withMessages ? createMessageTranslations() : undefined
  return (): Context => {
    const db = getDatabase()
    const card = findCard(target.characterId)
    if (!card) throw new ToolError('The card no longer exists')
    const chat = card.chats.find(room => room.id === target.roomId)
    return {
      db,
      card,
      chat,
      bookmarks: bookmarkState.catalog.entries,
      // The active preset and live toggles follow the room on screen.
      activatePrompt: id => {
        if (isOpenRoom(target)) changeToPreset(id)
      },
      toggleTemplate: () => (isOpenRoom(target) ? getToggleTemplate(db, card, chat) : ''),
      history: translations && { edit: editMessageWithUndo, remove: deleteMessages, translations },
      settings: () => listSettings(db),
      get assetExists() {
        return assetChecker(db, card, chat)
      },
    }
  }
}
