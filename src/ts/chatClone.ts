import { createEntityId } from 'src/ts/id';
import type { Chat } from './storage/database.svelte'

export function reissueChatIds(
    chat: Chat,
    sourceMessageIds: Iterable<string | undefined> = chat.message.map(message => message.chatId),
): Chat {
    chat.id = createEntityId()
    return reissueMessageIds(chat, sourceMessageIds)
}

// sourceMessageIds must include messages past the branch cut to distinguish them from legacy orphans.
export function reissueMessageIds(
    chat: Chat,
    sourceMessageIds: Iterable<string | undefined>,
): Chat {
    const idMap = new Map<string, string>()
    for (const message of chat.message) {
        const next = createEntityId()
        if (message.chatId) idMap.set(message.chatId, next)
        message.chatId = next
    }

    const sourceIds = new Set<string>()
    for (const id of sourceMessageIds) {
        if (id) sourceIds.add(id)
    }

    if (chat.hypaV3Data?.summaries) {
        const before = chat.hypaV3Data.summaries.length
        chat.hypaV3Data.summaries = chat.hypaV3Data.summaries.flatMap(summary => {
            const chatMemos: (string | null)[] = []
            for (const memo of summary.chatMemos ?? []) {
                // null denotes the greeting, which is absent from Chat.message and has no ID.
                if (memo == null) {
                    chatMemos.push(memo)
                    continue
                }
                const mapped = idMap.get(memo)
                if (mapped) chatMemos.push(mapped)
                else if (sourceIds.has(memo)) return []
                else chatMemos.push(memo)
            }
            return [{ ...summary, chatMemos }]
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
    if (chat.bookmarkNames) {
        chat.bookmarkNames = remapMessageKeyedRecord(chat.bookmarkNames, idMap)
    }
    if (chat.bookmarkTagIds) {
        chat.bookmarkTagIds = remapMessageKeyedRecord(chat.bookmarkTagIds, idMap)
    }

    return chat
}

function remapMessageKeyedRecord<T>(
    record: Record<string, T>,
    idMap: ReadonlyMap<string, string>,
): Record<string, T> {
    const remapped: Record<string, T> = {}
    for (const [id, value] of Object.entries(record)) {
        const mapped = idMap.get(id)
        if (mapped) remapped[mapped] = value
    }
    return remapped
}
