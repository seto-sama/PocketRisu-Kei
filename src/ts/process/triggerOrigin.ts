import { applyDelta, createDelta } from '../../../shared/guardedDelta.mjs'
import { getDatabase, normalizeChat, type Chat } from '../storage/database.svelte'
import {
  isChatGenerationProjectionActive,
  markChatWorkingCopyDirty,
  type ChatWorkingCopyTarget,
} from '../storage/chatWorkingCopy'
import { requestImmediateSave } from '../storage/databaseSave.svelte'

export function resolveTriggerOrigin(target: ChatWorkingCopyTarget) {
  const character = getDatabase().characters.find(character => character.chaId === target.characterId)
  const index = character?.chats.findIndex(chat => chat.id === target.chatId) ?? -1
  return character && index >= 0 ? { character, index, chat: character.chats[index] } : null
}

export async function saveTriggerChat(target: ChatWorkingCopyTarget): Promise<void> {
  const { characterId, chatId } = target
  const chat = resolveTriggerOrigin(target)?.chat
  // Without a projection, storage would save the streaming preview as an edit.
  if (!chat || (chat.isStreaming && !isChatGenerationProjectionActive(characterId, chatId))) return
  markChatWorkingCopyDirty(characterId, chatId)
  await requestImmediateSave({ characterIds: [characterId], chatTargets: [target] })
}

export async function commitTriggerChat(target: ChatWorkingCopyTarget, chat: Chat, base?: Chat): Promise<boolean> {
  const origin = resolveTriggerOrigin(target)
  if (!origin) return false
  // A replay may await more effects while the live room is still editable.
  if (base) chat = applyDelta(origin.chat, createDelta(base, chat))
  markChatWorkingCopyDirty(target.characterId, target.chatId)
  origin.character.chats[origin.index] = normalizeChat({ ...chat, id: target.chatId })
  await requestImmediateSave({ characterIds: [target.characterId], chatTargets: [target] })
  return true
}
