import { hasCbsSyntax } from '../parser/cbsCore'
import type { OpenAIChat } from './index.svelte'

// Prepare after position injection. Only literal output is safe across the trigger and memory passes.
export function preparePromptBlock<T>(source: string, render: () => T): () => T {
    if (hasCbsSyntax(source)) return render
    const value = render()
    return () => value
}

export function formatPromptSlots(
    messages: OpenAIChat[],
    format: string,
    parse: (text: string) => string,
    fallback = '',
) {
    return preparePromptBlock(format.replaceAll('{{slot}}', ''), () =>
        messages.map(chat => ({
            ...chat,
            content: parse(format).replace('{{slot}}', chat.content || fallback),
        })),
    )
}
