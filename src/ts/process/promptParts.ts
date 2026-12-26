import type { OpenAIChat } from './index.svelte'
import type { PromptItem } from './prompt'
import type { PromptSegment } from './promptSources'

// Saved in messages under the same keys as RisuAI's PromptTokenSource.
export type PromptPart =
  'prompt' | 'description' | 'persona' | 'lorebook' | 'authorNote' | 'memory' | 'chat' | 'postEverything' | 'other'
export type PromptPartTokens = Partial<Record<PromptPart, number>>

export function promptItemPart(item: PromptItem): PromptPart {
  switch (item.type) {
    case 'plain':
    case 'jailbreak':
    case 'chatML':
      return 'prompt'
    case 'authornote':
      return 'authorNote'
    case 'persona':
    case 'description':
    case 'lorebook':
    case 'memory':
    case 'postEverything':
      return item.type
    default:
      return 'other'
  }
}

export async function sumPromptPartTokens(
  prompt: OpenAIChat[],
  messageTokens: Map<OpenAIChat, number>,
  segments: WeakMap<OpenAIChat, PromptSegment[]>,
  countTokens: (chat: OpenAIChat) => Promise<number>,
): Promise<PromptPartTokens> {
  const parts: PromptPartTokens = {}
  const add = (part: PromptPart, tokens: number) => (parts[part] = (parts[part] ?? 0) + tokens)
  for (const chat of prompt) {
    const tokens = messageTokens.get(chat) ?? 0
    const merged = segments.get(chat) ?? []
    const firstPart = merged[0]?.part ?? 'other'
    if (merged.every(segment => segment.part === firstPart)) {
      add(firstPart, tokens)
      continue
    }
    const weights: number[] = []
    for (const { content } of merged) weights.push(await countTokens({ role: chat.role, content }))
    const total = weights.reduce((sum, weight) => sum + weight, 0)
    let weight = 0
    let assigned = 0
    // Rounding the running total keeps the shares adding up to the message.
    merged.forEach(({ part }, index) => {
      weight += weights[index]
      const end = Math.round((tokens * weight) / total)
      add(part, end - assigned)
      assigned = end
    })
  }
  return parts
}
