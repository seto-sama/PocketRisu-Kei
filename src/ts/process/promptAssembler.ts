import type { OpenAIChat } from './index.svelte'
import type { PromptSegment, PromptSource } from './promptSources'
import { hasMessagePayload } from './request/shared'

export function createPromptAssembler(options: { mergeAdjacentSystem: boolean }) {
  const messages: OpenAIChat[] = []
  // Kept off the messages so it never reaches a provider.
  const segments = new WeakMap<OpenAIChat, PromptSegment[]>()
  return {
    messages,
    segments,
    push(chats: OpenAIChat[], source: PromptSource) {
      // Overlapping cards can push the same message.
      for (const { part = source.part, ...entry } of chats) {
        // Empty turns would shift cache depth and prevent adjacent system-message merging.
        if (!hasMessagePayload(entry)) continue
        const segment = { source, part, content: entry.content }
        const last = messages.at(-1)
        if (
          options.mergeAdjacentSystem &&
          entry.role === 'system' &&
          last?.role === 'system' &&
          last.memo === entry.memo &&
          last.name === entry.name
        ) {
          last.content += '\n\n' + entry.content
          segments.get(last)?.push(segment)
        } else {
          messages.push(entry)
          segments.set(entry, [segment])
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
