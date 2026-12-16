import type { OpenAIChat } from './index.svelte'
import type { PromptSource } from './promptSources'
import { hasMessagePayload } from './request/shared'

export function createPromptAssembler(options: { mergeAdjacentSystem: boolean; trackSources: boolean }) {
    const messages: OpenAIChat[] = []
    // Kept off the message objects so preview-only metadata never reaches a provider request body.
    const sources = options.trackSources ? new WeakMap<OpenAIChat, PromptSource[]>() : undefined

    function addSource(chat: OpenAIChat, source: PromptSource | undefined) {
        if (!sources || !source) return
        const list = sources.get(chat)
        if (!list) sources.set(chat, [source])
        else if (!list.some(s => s.name === source.name && s.kind === source.kind)) list.push(source)
    }

    return {
        messages,
        sources,
        push(chats: OpenAIChat[], source?: PromptSource) {
            for (const chat of chats) {
                // Empty turns would shift cache depth and prevent adjacent system-message merging.
                if (!hasMessagePayload(chat)) continue
                const last = messages.at(-1)
                if (
                    options.mergeAdjacentSystem &&
                    chat.role === 'system' &&
                    last?.role === 'system' &&
                    last.memo === chat.memo &&
                    last.name === chat.name
                ) {
                    last.content += '\n\n' + chat.content
                    addSource(last, source)
                } else {
                    // Overlapping cards need independent content, source metadata and cache points.
                    const entry = { ...chat }
                    messages.push(entry)
                    addSource(entry, source)
                }
            }
        },
        /** Marks the last `depth` matching messages. */
        markCachePoints(depth: number, matches: (chat: OpenAIChat) => boolean) {
            let remaining = depth
            for (let pointer = messages.length - 1; pointer >= 0 && remaining !== 0; pointer--) {
                if (matches(messages[pointer])) {
                    messages[pointer].cachePoint = true
                    remaining--
                }
            }
        },
    }
}
