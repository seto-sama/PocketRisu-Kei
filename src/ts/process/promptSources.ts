import type { OpenAIChat } from './index.svelte'

export type PromptSource = { name: string; kind: string }

// editRequest can return fresh objects; preserve identity matches before matching content or position.
export function relinkPromptSources(
    before: OpenAIChat[],
    after: OpenAIChat[],
    sources: WeakMap<OpenAIChat, PromptSource[]>,
) {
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
        if (sources.has(chat)) return
        const candidates = unmatched.get(chat.role + '\0' + chat.content)
        const match = candidates?.values().next().value
        if (match === undefined) {
            pending.push(index)
            return
        }
        candidates?.delete(match)
        used.add(match)
        sources.set(chat, sources.get(before[match]) ?? [])
    })
    if (before.length !== after.length) return
    for (const index of pending) {
        if (!used.has(index)) sources.set(after[index], sources.get(before[index]) ?? [])
    }
}
