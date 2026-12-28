import { getChatDatabase } from '../../storage/chatPromptState.svelte'
import type { Chat, Message } from '../../storage/chatTypes'
import { cloneStoredValue } from '../../storage/cloneStoredValue'

export interface SerializableSummary {
  text: string
  /** Linked message IDs. null denotes the greeting, which has no ID. */
  chatMemos: (string | null)[]
  isImportant: boolean
  categoryId?: string
  tags?: string[]
}
export interface SerializableHypaV3Data {
  summaries: SerializableSummary[]
  categories?: { id: string; name: string }[]
  metrics?: {
    lastImportantSummaries: number[]
    lastRecentSummaries: number[]
    lastSimilarSummaries: number[]
    lastRandomSummaries: number[]
  }
}

/** Where the summarized part of `memos` (null: greeting) ends, skipping trailing summaries that lost their messages. */
export function summarizedEnd(memos: (string | null)[], summaries: SerializableSummary[]) {
  const ends = new Map(memos.map((memo, index) => [memo, index + 1]))
  for (const { chatMemos } of summaries.toReversed()) {
    const end = chatMemos.reduce((end, memo) => ends.get(memo) ?? end, 0)
    if (end) return end
  }
  return 0
}

/** Index of the first message no summary covers yet. The greeting has index -1. */
export function unsummarizedStart(chat: Chat) {
  return summarizedEnd([null, ...chat.message.map(message => message.chatId)], chat.hypaV3Data?.summaries ?? []) - 1
}

/** Whether summaries of messages past a branch or rewind point stay, as they always do upstream. */
export function preservesLaterSummaries(chat: Chat) {
  const db = getChatDatabase(chat)
  const settings = db.hypaV3Presets[db.hypaV3PresetId]?.settings
  return !!settings?.preserveOrphanedMemory && !settings.preserveOnlyEarlierMemory
}

export function dropSummaries(chat: Chat, messages: Message[]) {
  const ids = new Set(messages.map(message => message.chatId))
  const dropped = (chat.hypaV3Data?.summaries ?? []).flatMap((summary, index) =>
    summary.chatMemos.some(memo => ids.has(memo)) ? [{ index, summary: cloneStoredValue(summary) }] : [],
  )
  if (!dropped.length) return () => {}
  for (const { index } of dropped.toReversed()) chat.hypaV3Data.summaries.splice(index, 1)
  // Metrics refer to summaries by index.
  delete chat.hypaV3Data.metrics
  return ({ hypaV3Data }: Chat) => {
    if (!hypaV3Data) return
    for (const { index, summary } of dropped) hypaV3Data.summaries.splice(index, 0, cloneStoredValue(summary))
    delete hypaV3Data.metrics
  }
}
