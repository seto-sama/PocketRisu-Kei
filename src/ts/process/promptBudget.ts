import type { OpenAIChat } from './index.svelte'

/** Drops the oldest history messages until the prompt fits, always keeping the newest one. */
export function trimOldestHistory(chats: OpenAIChat[], chatTokens: number[], tokens: number, maxTokens: number) {
  let offset = 0
  while (tokens > maxTokens) {
    if (chats.length - offset <= 1) return { fits: false, chats, tokens }
    tokens -= chatTokens[offset]
    offset++
  }
  return { fits: true, chats: offset ? chats.slice(offset) : chats, tokens }
}

export function dropRemovableUntilFits(
  prompt: OpenAIChat[],
  tokens: number,
  maxTokens: number,
  messageTokens: Map<OpenAIChat, number>,
) {
  const kept = prompt.filter(chat => {
    if (tokens <= maxTokens || !chat.removable) return true
    tokens -= messageTokens.get(chat) ?? 0
    return false
  })
  return { fits: tokens <= maxTokens, prompt: kept, tokens }
}
