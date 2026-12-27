import { createEntityId } from 'src/ts/id'
import type { Chat } from './storage/database.svelte'

export function reissueChatIds(chat: Chat, sourceMessageIds?: Iterable<string | undefined>): Chat {
  chat.id = createEntityId()
  return reissueMessageIds(chat, sourceMessageIds)
}

// Pass every source ID to drop summaries of messages the copy omits. Older orphans stay either way.
export function reissueMessageIds(chat: Chat, sourceMessageIds?: Iterable<string | undefined>): Chat {
  const idMap = new Map<string, string>()
  for (const message of chat.message) {
    const next = createEntityId()
    if (message.chatId) idMap.set(message.chatId, next)
    message.chatId = next
  }
  if (chat.hypaV3Data?.summaries) {
    const sourceIds = new Set(sourceMessageIds)
    const before = chat.hypaV3Data.summaries.length
    chat.hypaV3Data.summaries = chat.hypaV3Data.summaries.flatMap(summary => {
      const memos = summary.chatMemos ?? []
      if (memos.some(memo => sourceIds.has(memo) && !idMap.has(memo))) return []
      return [{ ...summary, chatMemos: memos.map(memo => idMap.get(memo) ?? memo) }]
    })
    if (chat.hypaV3Data.summaries.length !== before) {
      // Dropping summaries invalidates the summary indexes in metrics.
      delete chat.hypaV3Data.metrics
    }
  }
  if (chat.bookmarks) {
    chat.bookmarks = chat.bookmarks.flatMap(id => {
      const mapped = idMap.get(id)
      return mapped ? [mapped] : []
    })
  }
  if (chat.bookmarkNames) chat.bookmarkNames = remapMessageKeyedRecord(chat.bookmarkNames, idMap)
  if (chat.bookmarkTagIds) chat.bookmarkTagIds = remapMessageKeyedRecord(chat.bookmarkTagIds, idMap)
  return chat
}

function remapMessageKeyedRecord<T>(record: Record<string, T>, idMap: ReadonlyMap<string, string>): Record<string, T> {
  const remapped: Record<string, T> = {}
  for (const [id, value] of Object.entries(record)) {
    const mapped = idMap.get(id)
    if (mapped) remapped[mapped] = value
  }
  return remapped
}
