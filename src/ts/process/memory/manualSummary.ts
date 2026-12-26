import type { Chat } from '../../storage/chatTypes'

// Manual summaries start after the last linked message. The greeting has index -1.
export function manualSummaryStart(chat: Chat) {
  const last = chat.hypaV3Data?.summaries.at(-1)
  if (!last) return -1
  const memo = last.chatMemos.at(-1)
  if (memo == null) return 0
  const index = chat.message.findIndex(message => message.chatId === memo)
  return index < 0 ? -1 : index + 1
}
