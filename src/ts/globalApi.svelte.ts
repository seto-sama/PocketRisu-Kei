import { createBlankChat } from '../../shared/characterDefaults.mjs'
import { getChatPage, setChatPage } from './storage/chatSelection.svelte'
import {
  type Chat,
  type character,
  getDatabase,
  pocketKeiVer,
  getCurrentCharacter,
  loadTogglesFromChat,
  newChatModelDefaults,
} from './storage/database.svelte'
import {
  DBState,
  selIdState,
  invalidateChatRoom,
  claimLoadingOverlay,
  dismissClaimedLoadingOverlay,
  uiState,
} from './stores.svelte'
import { saveChatToServer, ensureChatHydrated, loadChatPreview } from './storage/chatStorage'
import { markChatWorkingCopyDirty } from './storage/chatWorkingCopy'
import { reissueChatIds } from './chatClone'
import { preservesLaterSummaries } from './process/memory/hypav3Data'
import { finalizeImportedBookmarks, prepareBookmarkCompatibleChats } from './bookmarks/bookmarkService.svelte'
import { forageStorage } from './storage/client'
import { getSyncClientId } from './storage/nodeStorage'
import { language } from 'src/lang'
import { getServerFetchLogById, getServerFetchLogs, type FetchLog } from './requestLogStore'
import { configureRevenantGenerationClient } from './process/revenant/transport'
import { requestImmediateSave } from './storage/databaseSave.svelte'

configureRevenantGenerationClient({
  createAuth: () => forageStorage.createAuth(),
  getSyncClientId,
})

export async function getFetchData(id: string): Promise<FetchLog | null> {
  if (!id) return null
  try {
    const [latest] = (await getServerFetchLogs({ chatId: id, limit: 1 })).content
    return latest ? await getServerFetchLogById(latest.id) : null
  } catch {
    return null
  }
}

export function checkCharOrder() {
  const db = getDatabase()
  db.characterOrder = db.characterOrder ?? []
  if (db.hiddenCharacterIds?.length) {
    const knownIds = new Set(db.characters.map(character => character.chaId))
    const hiddenIds = [...new Set(db.hiddenCharacterIds)].filter(id => knownIds.has(id))
    if (hiddenIds.length !== db.hiddenCharacterIds.length) db.hiddenCharacterIds = hiddenIds
  }
  const orderedIds = new Set<string>()
  for (let i = 0; i < db.characterOrder.length; i++) {
    const folder = db.characterOrder[i]
    if (typeof folder !== 'string' && folder) {
      for (const f of folder.data) {
        orderedIds.add(f)
      }
    }
    if (typeof folder === 'string') orderedIds.add(folder)
  }
  const charIds = new Set<string>()
  for (let i = 0; i < db.characters.length; i++) {
    const char = db.characters[i]
    const charId = char.chaId
    if (!char.trashTime) charIds.add(charId)
    if (!orderedIds.has(charId)) {
      if (charId !== '§temp' && !char.trashTime) db.characterOrder.push(charId)
    }
  }
  for (let i = 0; i < db.characterOrder.length; i++) {
    const data = db.characterOrder[i]
    if (typeof data !== 'string') {
      if (!data) {
        db.characterOrder.splice(i, 1)
        i--
        continue
      }
      for (let i2 = 0; i2 < data.data.length; i2++) {
        const data2 = data.data[i2]
        if (!charIds.has(data2)) {
          data.data.splice(i2, 1)
          i2--
        }
      }
      if (data.data.length === 0) {
        db.characterOrder.splice(i, 1)
        i--
        continue
      }
      db.characterOrder[i] = data
    } else {
      if (!charIds.has(data)) {
        db.characterOrder.splice(i, 1)
        i--
      }
    }
  }
}

export function openURL(url: string) {
  window.open(url, '_blank')
}

export function getVersionString(): string {
  return pocketKeiVer
}

export function aiLawApplies(): boolean {
  return true
}

export const chatFoldedState = $state<{
  data: null | { targetCharacterId: string; targetChatId: string; targetMessageId: string }
}>({ data: null })

function isFoldedRoom(target: typeof chatFoldedState.data) {
  const char = DBState.db.characters[selIdState.selId]
  return target.targetCharacterId === char?.chaId && target.targetChatId === char.chats?.[getChatPage(char)]?.id
}

const foldedMessageIndex = $derived.by(() => {
  const target = chatFoldedState.data
  if (!target || !isFoldedRoom(target)) return -1
  const char = DBState.db.characters[selIdState.selId]
  return char.chats[getChatPage(char)].message.findIndex(v => v.chatId === target.targetMessageId)
})
export const chatFoldedStateMessageIndex = {
  get index() {
    return foldedMessageIndex
  },
}

$effect.root(() => {
  $effect(() => {
    if (chatFoldedState.data && !isFoldedRoom(chatFoldedState.data)) chatFoldedState.data = null
  })
})

export function foldChatToMessage(targetMessageId: string) {
  const char = getCurrentCharacter()
  chatFoldedState.data = {
    targetCharacterId: char.chaId,
    targetChatId: char.chats[getChatPage(char)].id,
    targetMessageId,
  }
}

export function hydrateSelectedChat(char: character, index: number, source: string) {
  const capturedCharacterId = char.chaId
  const capturedChatId = char.chats[index].id
  let cancelled = false
  const releaseOverlay = claimLoadingOverlay(language.loading ?? '', () => {
    cancelled = true
    uiState.chatDeselected = true
    releaseOverlay()
  })
  void ensureChatHydrated(char, index)
    .then(hydrated => {
      if (cancelled) return
      const activeCharacter = DBState.db.characters[selIdState.selId]
      const activeChat = activeCharacter?.chats[getChatPage(activeCharacter)]
      if (
        hydrated &&
        activeCharacter?.chaId === capturedCharacterId &&
        activeChat?.id === capturedChatId &&
        !activeChat._placeholder
      ) {
        // A preview rendered without the chat's variables; drop script results cached from it.
        invalidateChatRoom()
        loadTogglesFromChat(activeChat)
      }
    })
    .catch(e => {
      console.error(`[${source}] hydration failed:`, e)
    })
    .finally(() => {
      if (!cancelled) releaseOverlay()
    })
  void loadChatPreview(capturedCharacterId, capturedChatId, DBState.db.chatLoadInitialPages).then(shown => {
    if (shown && !cancelled) releaseOverlay()
  })
}

export function changeChatTo(IdOrIndex: string | number) {
  let index = -1
  if (typeof IdOrIndex === 'number') index = IdOrIndex
  if (typeof IdOrIndex === 'string') {
    const currentCharacter = getCurrentCharacter()
    index = currentCharacter.chats.findIndex(v => {
      return v.id === IdOrIndex
    })
  }
  if (index === -1) return
  uiState.chatDeselected = false
  const char = DBState.db.characters[selIdState.selId]
  const newChat = char.chats[index]
  setChatPage(char, index)
  if (newChat) {
    dismissClaimedLoadingOverlay()
    if (newChat._placeholder) {
      hydrateSelectedChat(char, index, 'changeChatTo')
    } else {
      loadTogglesFromChat(newChat)
    }
  }
  invalidateChatRoom()
}

export function createChatCopyName(
  originalName: string,
  type: 'Copy' | 'Branch',
  chats = getCurrentCharacter().chats,
): string {
  const name = originalName.replaceAll(/\(((Copy|Branch)( \d+)?)\)$/g, '').trim()
  let copyIndex = 1
  let newName = `${name} (${type})`
  while (chats.find(v => v.name === newName)) {
    copyIndex++
    newName = `${name} (${type} ${copyIndex})`
  }
  return newName
}

export async function createPersistedChatCopy(
  character: character,
  source: Chat,
  type: 'Copy' | 'Branch',
  prepare?: (copy: Chat) => void,
): Promise<Chat> {
  const compatible = await prepareBookmarkCompatibleChats(character.chaId, [source])
  const copy = compatible.chats[0]
  const dropsCutSummaries = prepare && !(type === 'Branch' && preservesLaterSummaries(source))
  const sourceMessageIds = dropsCutSummaries ? copy.message.map(message => message.chatId) : undefined
  copy.name = createChatCopyName(copy.name, type, character.chats)
  prepare?.(copy)
  reissueChatIds(copy, sourceMessageIds)
  await createPersistedChat(character, copy)
  await finalizeImportedBookmarks([copy])
  return copy
}

export function createNewChat(character: character) {
  return createPersistedChat(character, {
    ...createBlankChat(),
    ...newChatModelDefaults(),
    name: `${language.newChat} ${character.chats.length + 1}`,
    fmIndex: -1,
  })
}

export async function createPersistedChat(character: character, chat: Chat, index = 0): Promise<Chat> {
  character.chats.splice(index, 0, chat)
  // The per-chat save queue snapshots later edits only after this creation commit's ETag is acked.
  changeChatTo(chat.id)
  markChatWorkingCopyDirty(character.chaId, chat.id)
  await saveChatToServer(character.chaId, chat.id, chat)
  await requestImmediateSave({ characterIds: [character.chaId] })
  return chat
}
