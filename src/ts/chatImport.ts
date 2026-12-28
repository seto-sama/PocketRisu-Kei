import { assertUniqueEntityIds, createEntityId } from './id'
import { reissueChatIds } from './chatClone'
import type { ChatFolder, character } from './storage/chatTypes'
import { normalizeChatFields } from './storage/chatNormalization'
import { isRecord } from './util/isRecord'
import { requestImmediateSave } from './storage/databaseSave.svelte'
import { remapBookmarkTags } from './bookmarks/bookmarkData'
import { finalizeImportedBookmarks, mergeBookmarkTagsForImport } from './bookmarks/bookmarkService.svelte'

function prepareChatImport(data: unknown, existingFolders: ChatFolder[] = []) {
  if (!isRecord(data) || data.ver !== 2 || (data.type !== 'risuAllChats' && data.type !== 'risuChat')) return
  const source = Array.isArray(data.data) ? data.data : [data.data]
  if (!source.every(isRecord)) return
  if (data.folders != null && !Array.isArray(data.folders)) return
  const folders = data.folders as ChatFolder[] | undefined
  const existingIds = new Set(existingFolders.map(folder => folder.id))
  const folderIdMap = new Map<string, string>()
  if (folders) {
    assertUniqueEntityIds(folders)
    for (const folder of folders) {
      if (!existingIds.has(folder.id)) continue
      const id = createEntityId()
      folderIdMap.set(folder.id, id)
      folder.id = id
    }
  }
  const chats = source.map(value => {
    const chat = normalizeChatFields(value)
    assertUniqueEntityIds(chat.message, 'chatId', { allowMissing: true })
    if (chat.folderId) chat.folderId = folderIdMap.get(chat.folderId) ?? chat.folderId
    return reissueChatIds(chat)
  })
  if (chats.length) {
    const tagIdMap = mergeBookmarkTagsForImport(data.bookmarkTags)
    for (const chat of chats) remapBookmarkTags(chat, tagIdMap)
  }
  return { chats, folders }
}

export async function importRisuChats(data: unknown, target: character | undefined): Promise<boolean> {
  if (!target) return false
  const imported = prepareChatImport(data, target.chatFolders)
  if (!imported?.chats.length) return false
  const { chats: importedChats, folders } = imported
  for (const chat of importedChats) chat.fmIndex ??= -1
  if (folders?.length) (target.chatFolders ??= []).push(...folders)
  target.chats.unshift(...importedChats)
  await requestImmediateSave({
    characterIds: [target.chaId],
    chatTargets: importedChats.map(chat => ({ characterId: target.chaId, chatId: chat.id })),
  })
  await finalizeImportedBookmarks(importedChats)
  return true
}
