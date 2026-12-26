import type { OpenAIChat } from './index.svelte'
import type { PromptPart } from './promptParts'

export type PromptSource = { name: string; kind: string; part: PromptPart }
export type PromptSegment = { source: PromptSource; part: PromptPart; content: string }

export function uniquePromptSources(segments: PromptSegment[]): PromptSource[] {
  const sources: PromptSource[] = []
  for (const { source } of segments) {
    if (!sources.some(s => s.name === source.name && s.kind === source.kind)) sources.push(source)
  }
  return sources
}

// editRequest can return fresh objects; preserve identity matches before matching content or position.
export function relinkPromptSegments(
  before: OpenAIChat[],
  after: OpenAIChat[],
  segments: WeakMap<OpenAIChat, PromptSegment[]>,
) {
  if (after.every(chat => segments.has(chat))) return
  const retained = new Set(after)
  const unmatched = new Map<string, Set<number>>()
  const used = new Set<number>()
  before.forEach((chat, index) => {
    if (retained.has(chat)) {
      used.add(index)
      return
    }
    const key = chat.role + '\0' + chat.content
    const candidates = unmatched.get(key) ?? new Set<number>()
    candidates.add(index)
    unmatched.set(key, candidates)
  })
  const pending: number[] = []
  after.forEach((chat, index) => {
    if (segments.has(chat)) return
    const candidates = unmatched.get(chat.role + '\0' + chat.content)
    const match = candidates?.values().next().value
    if (match === undefined) {
      pending.push(index)
      return
    }
    candidates?.delete(match)
    used.add(match)
    segments.set(chat, segments.get(before[match]) ?? [])
  })
  if (before.length !== after.length) return
  for (const index of pending) {
    if (!used.has(index)) segments.set(after[index], segments.get(before[index]) ?? [])
  }
}
