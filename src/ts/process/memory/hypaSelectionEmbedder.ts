import { createSerialQueue } from '../../util/serialQueue'
import { chunkEmbeddingInputs, groupSummaryChunks } from './embeddingModels'
import { countTokens } from '../../tokenizer'
import type { HypaSelectionEmbedder } from '../../../../shared/hypaSelection.mjs'
import { HypaProcesser, getPersistedHypaVectors, setPersistedHypaVector, type VectorArray } from './hypamemory'
import { runConcurrently } from '../../util/runConcurrently'

type HypaChunk = Parameters<HypaSelectionEmbedder['documents']>[0][number]

export function createClientHypaEmbedder(
  tokenizer: string,
  maxConcurrent: number,
  onQueueChange?: (queued: number) => void,
): HypaSelectionEmbedder {
  const count = (text: string) => countTokens(text, tokenizer)
  const processor = new HypaProcesser()
  const { contextual } = processor

  async function embedBatches(inputs: string[], inputType: 'query' | 'document'): Promise<VectorArray[]> {
    const batches = await chunkEmbeddingInputs(inputs, count)
    const tasks = batches.map(batch => () => processor.getEmbeds(batch, inputType))
    return (await runConcurrently(tasks, maxConcurrent, onQueueChange)).flat()
  }

  async function documents(chunks: HypaChunk[]): Promise<VectorArray[]> {
    if (!contextual) {
      return processor.addText(
        chunks.map(chunk => chunk.content),
        texts => embedBatches(texts, 'document'),
      )
    }
    const groupList = groupSummaryChunks(chunks).map(({ indexes, texts }) => {
      const suffix = contextual.getCacheKeySuffix(texts)
      // Repeated texts can have different contextual vectors within a summary.
      const positional = new Set(texts).size !== texts.length
      return {
        indexes,
        texts,
        keys: texts.map((text, position) => `${text}${suffix}${positional ? `|chunk:${position}` : ''}`),
      }
    })
    const vectors: VectorArray[] = new Array(chunks.length)
    const cached = await getPersistedHypaVectors(groupList.flatMap(group => group.keys))
    let offset = 0
    const toEmbed = groupList.filter(group => {
      const groupCached = cached.slice(offset, offset + group.keys.length)
      offset += group.keys.length
      if (groupCached.some(vector => !vector)) return true
      group.indexes.forEach((chunkIndex, position) => {
        vectors[chunkIndex] = groupCached[position].embedding
      })
      return false
    })
    if (toEmbed.length > 0) {
      const embedded: VectorArray[][] = []
      for (const batch of await chunkEmbeddingInputs(
        toEmbed.map(group => group.texts),
        count,
      )) {
        embedded.push(...(await contextual.embed(batch, 'document')))
      }
      for (let groupIndex = 0; groupIndex < toEmbed.length; groupIndex++) {
        const group = toEmbed[groupIndex]
        for (let position = 0; position < group.indexes.length; position++) {
          const embedding = embedded[groupIndex]?.[position]
          if (!embedding) throw new Error(`Failed to create vector for summary chunk:\n${group.texts[position]}`)
          vectors[group.indexes[position]] = embedding
          await setPersistedHypaVector(group.keys[position], {
            content: group.texts[position],
            embedding,
          })
        }
      }
    }
    return vectors
  }

  // Serialize queries and documents so maxConcurrent bounds the full selection.
  const serialized = createSerialQueue()
  return {
    documents: chunks => serialized(() => documents(chunks)),
    queries: contents => serialized(() => embedBatches(contents, 'query')),
  }
}
