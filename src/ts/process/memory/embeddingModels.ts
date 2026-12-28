export const remoteHypaModels = [
  'custom',
  'ada',
  'openai3small',
  'openai3large',
  'voyage4large',
  'voyageContext3',
  'voyageContext4',
] as const
export type HypaModel = (typeof remoteHypaModels)[number]
export const DEFAULT_HYPA_MODEL: HypaModel = 'openai3small'

export function embeddingProvider(model: string) {
  if (model === 'custom') return 'custom'
  return model === 'voyage4large' || model in voyageContextModels ? 'voyage' : 'openai'
}

export const openAIEmbeddingModels = {
  ada: 'text-embedding-ada-002',
  openai3small: 'text-embedding-3-small',
  openai3large: 'text-embedding-3-large',
}

export function groupSummaryChunks(chunks: { summaryIndex: number; content: string }[]) {
  const groups = new Map<number, number[]>()
  chunks.forEach(({ summaryIndex }, i) => {
    const group = groups.get(summaryIndex)
    if (group) group.push(i)
    else groups.set(summaryIndex, [i])
  })
  return Array.from(groups.values(), indexes => ({ indexes, texts: indexes.map(i => chunks[i].content) }))
}

export const voyageContextModels: Partial<Record<string, string>> = {
  voyageContext3: 'voyage-context-3',
  voyageContext4: 'voyage-context-4',
}

const maxTokens = 110_000
const maxChunks = 16_000

export async function chunkEmbeddingInputs<T extends string | string[]>(
  items: T[],
  count: (text: string) => Promise<number>,
): Promise<T[][]> {
  const batches: T[][] = []
  let batch: T[] = []
  let tokens = 0
  let chunks = 0
  for (const item of items) {
    const group = typeof item === 'string' ? [item] : item
    let size = 0
    for (const text of group) size += await count(text)
    // Splitting a contextual group would change every vector in it.
    if (size > maxTokens || group.length > maxChunks) {
      throw new Error(
        `Embedding input exceeds the request limit (${size}/${maxTokens} tokens, ${group.length}/${maxChunks} chunks)`,
      )
    }
    if (
      batch.length === (typeof item === 'string' ? 50 : 1000) ||
      tokens + size > maxTokens ||
      chunks + group.length > maxChunks
    ) {
      batches.push(batch)
      batch = []
      tokens = chunks = 0
    }
    batch.push(item)
    tokens += size
    chunks += group.length
  }
  if (batch.length) batches.push(batch)
  return batches
}
