import { describe, expect, it } from 'vitest'
import type { OpenAIChat } from './index.svelte'
import { relinkPromptSources, type PromptSource } from './promptSources'

function fixture(messages: OpenAIChat[]) {
    const sources = new WeakMap<OpenAIChat, PromptSource[]>(
        messages.map((message, index) => [message, [{ name: `card-${index}`, kind: 'plain' }]]),
    )
    const names = (messages: OpenAIChat[]) =>
        messages.map(message => sources.get(message)?.map(source => source.name) ?? [])
    return { sources, names }
}

describe('prompt source attribution after editRequest', () => {
    it('matches reordered clones by content and edits by an unclaimed position', () => {
        const before: OpenAIChat[] = [
            { role: 'system', content: 'instructions' },
            { role: 'user', content: 'question' },
            { role: 'assistant', content: 'answer' },
        ]
        const { sources, names } = fixture(before)
        const after = [{ ...before[2] }, { ...before[1], content: 'edited' }, { ...before[0] }]

        relinkPromptSources(before, after, sources)

        expect(names(after)).toEqual([['card-2'], ['card-1'], ['card-0']])
    })
})
