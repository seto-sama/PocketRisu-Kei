import { voyageContextModels } from './embeddingModels'
import { globalFetch } from 'src/ts/globalApi.svelte'
import { getDatabase } from 'src/ts/storage/database.svelte'
import type { VectorArray } from './hypamemory'

// Changing this hash invalidates every cached contextual embedding key.
function contextHash(texts: string[]): string {
  let h = 0x811c9dc5
  const s = texts.join('\0')
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

export function getContextProvider(hypaModel: string) {
  const model = voyageContextModels[hypaModel]
  if (!model) return null

  async function embed(inputs: string[][], input_type: 'query' | 'document') {
    const apiKey = getDatabase().voyageApiKey.trim()
    if (!apiKey) throw new Error(model + ' requires a Voyage API Key')
    const { ok, data } = await globalFetch('https://api.voyageai.com/v1/contextualizedembeddings', {
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      body: { model, inputs, input_type },
    })
    const groups = (data as { data?: { data: { embedding: VectorArray }[] }[] })?.data
    if (!ok || !Array.isArray(groups)) throw new Error(JSON.stringify(data))
    return groups.map(group => group.data.map(item => item.embedding))
  }

  return {
    embed,
    getCacheKeySuffix(texts: string[]) {
      const context = texts.length > 1 ? `|ctx:${contextHash(texts)}` : ''
      return `|${model}${context}`
    },
  }
}
