import type { OpenAIChat } from './index.svelte'
import { hasMessagePayload } from './request/shared'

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

/** Empties removable messages from the start until the final prompt fits, then drops the empty ones. */
export async function clearRemovableUntilFits(
    prompt: OpenAIChat[],
    tokens: number,
    maxTokens: number,
    countTokens: (chat: OpenAIChat) => Promise<number>,
) {
    if (tokens <= maxTokens) return { fits: true, prompt, tokens }
    for (let pointer = 0; tokens > maxTokens; pointer++) {
        if (pointer >= prompt.length) return { fits: false, prompt, tokens }
        if (prompt[pointer].removable) {
            tokens -= await countTokens(prompt[pointer])
            prompt[pointer].content = ''
        }
    }
    return { fits: true, prompt: prompt.filter(hasMessagePayload), tokens }
}
