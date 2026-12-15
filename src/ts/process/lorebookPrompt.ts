import { risuChatParser } from '../parser/cbsParser'
import type { character } from '../storage/database.svelte'
import { tokenize } from '../tokenizer'

interface LorebookPromptCandidate {
    prompt: string
    priority: number
    order: number
}

type BudgetedLorebookPrompt<T extends LorebookPromptCandidate> = T & {
    tokens: number
}

export function renderLorebookContent(content: string, char: character): string {
    return risuChatParser(content, { chara: char })
}

export function countLorebookPromptTokens(content: string, char: character): Promise<number> {
    return tokenize(renderLorebookContent(content, char))
}

// Budget CBS output so hidden template text does not consume tokens.
export async function selectLorebookPromptsWithinBudget<T extends LorebookPromptCandidate>(
    candidates: readonly T[],
    tokenBudget: number,
    char: character,
): Promise<BudgetedLorebookPrompt<T>[]> {
    const prioritized = [...candidates].sort((a, b) => b.priority - a.priority)
    const selected: BudgetedLorebookPrompt<T>[] = []
    let usedTokens = 0

    for (const candidate of prioritized) {
        const tokens = await countLorebookPromptTokens(candidate.prompt, char)

        if (usedTokens + tokens <= tokenBudget) {
            usedTokens += tokens
            selected.push({ ...candidate, tokens })
        }
    }

    return selected.sort((a, b) => b.order - a.order)
}
