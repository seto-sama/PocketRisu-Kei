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

/** Lua loadLoreBooks keeps prompt order and stops at the first book over budget, unlike the prompt selection above. */
export async function takeLorebookPromptsInOrder(
  prompts: readonly { prompt: string; role: string }[],
  tokenBudget: number,
  render: (content: string) => string,
): Promise<{ data: string; role: string }[]> {
  const taken: { data: string; role: string }[] = []
  let usedTokens = 0
  for (const { prompt, role } of prompts) {
    const data = render(prompt).trim()
    if (!data) continue
    const tokens = await tokenize(data)
    if (usedTokens + tokens > tokenBudget) break
    usedTokens += tokens
    taken.push({ data, role: role === 'assistant' ? 'char' : role })
  }
  return taken
}
