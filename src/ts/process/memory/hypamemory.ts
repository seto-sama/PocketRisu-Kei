import { tokenize } from '../../tokenizer'
import { hypaVectorCachePrefix } from '../../../../shared/cacheStorage.mjs'
import { forageStorage } from 'src/ts/storage/client'
import { globalFetch } from 'src/ts/globalApi.svelte'
import { appendLastPath } from 'src/ts/util'
import { getDatabase } from 'src/ts/storage/database.svelte'
import {
  makeHashedStorageKey,
  readPersistentJsonBatch,
  removePersistentKeys,
  writePersistentJson,
} from 'src/ts/storage/persistentKv'
import { getContextProvider } from './contextualEmbedding'
import { isLocalNetworkUrl } from 'src/ts/network/localNetwork'

import { DEFAULT_HYPA_MODEL, chunkEmbeddingInputs, openAIEmbeddingModels } from './embeddingModels'
export { DEFAULT_HYPA_MODEL, type HypaModel } from './embeddingModels'

export const hypaVectorCache = new Map<string, memoryVector>()
export { hypaVectorCachePrefix }
const MAX_CACHED_VECTORS = 512

export async function prepareUnusedHypaCleanup(summaries: string[]) {
  const unused: { storageKey: string; cacheKey?: string }[] = []
  let bytes = 0
  for await (const page of forageStorage.hypaMetadata()) {
    for (const { storageKey, cacheKey, content, bytes: size } of page) {
      if (content && summaries.some(summary => summary.includes(content))) continue
      unused.push({ storageKey, cacheKey })
      bytes += size
    }
  }
  if (!unused.length) return null
  return {
    count: unused.length,
    bytes,
    remove: () =>
      removePersistentKeys(
        unused,
        item => item.storageKey,
        batch => {
          for (const { cacheKey } of batch) if (cacheKey) hypaVectorCache.delete(cacheKey)
        },
      ),
  }
}

function rememberVector(key: string, value: memoryVector): void {
  hypaVectorCache.delete(key)
  hypaVectorCache.set(key, value)
  while (hypaVectorCache.size > MAX_CACHED_VECTORS) {
    hypaVectorCache.delete(hypaVectorCache.keys().next().value)
  }
}

const MAX_ERROR_BODY_LENGTH = 300

/** Keeps embedding service error bodies useful without flooding the chat UI. */
function truncateErrorBody(data: unknown): string {
  let text: string
  try {
    text = typeof data === 'string' ? data : JSON.stringify(data)
  } catch {
    text = String(data)
  }
  text = text ?? String(data)
  return text.length > MAX_ERROR_BODY_LENGTH ? `${text.slice(0, MAX_ERROR_BODY_LENGTH)}… (${text.length} chars)` : text
}

export async function getPersistedHypaVectors(cacheKeys: string[]): Promise<(memoryVector | undefined)[]> {
  const results = cacheKeys.map(key => {
    const value = hypaVectorCache.get(key)
    if (value !== undefined) rememberVector(key, value)
    return value
  })
  const missing = cacheKeys.flatMap((key, index) => (results[index] === undefined ? [{ key, index }] : []))
  if (missing.length === 0) return results
  const storageKeys = await Promise.all(missing.map(({ key }) => makeHashedStorageKey(hypaVectorCachePrefix, key)))
  const payloads = await readPersistentJsonBatch<{ key: string; value: memoryVector }>([...new Set(storageKeys)]).catch(
    () => new Map(),
  )
  missing.forEach(({ key, index }, offset) => {
    const payload = payloads.get(storageKeys[offset])
    if (!payload || payload.key !== key) return
    rememberVector(key, payload.value)
    results[index] = payload.value
  })
  return results
}

export async function setPersistedHypaVector(cacheKey: string, value: memoryVector) {
  const normalizedValue: memoryVector = {
    ...value,
    embedding: Array.from(value.embedding),
  }
  rememberVector(cacheKey, normalizedValue)
  const storageKey = await makeHashedStorageKey(hypaVectorCachePrefix, cacheKey)
  await writePersistentJson(storageKey, {
    key: cacheKey,
    value: normalizedValue,
  })
}

export class HypaProcesser {
  readonly model = getDatabase().hypaModel || DEFAULT_HYPA_MODEL
  readonly contextual = getContextProvider(this.model)
  private vectors = new Map<string, VectorArray>()

  private async embedDocuments(texts: string[]): Promise<VectorArray[]> {
    const subPrompts = await chunkEmbeddingInputs(texts, tokenize)
    const embeddings: VectorArray[] = []
    for (const input of subPrompts) {
      embeddings.push(...(await this.getEmbeds(input, 'document')))
    }
    return embeddings
  }
  async getEmbeds(input: string[] | string, inputType: 'query' | 'document' = 'query'): Promise<VectorArray[]> {
    const db = getDatabase()
    if (this.contextual) {
      const texts = typeof input === 'string' ? [input] : input
      const groups = await this.contextual.embed(
        texts.map(text => [text]),
        inputType,
      )
      return groups.map(group => group[0])
    }
    let gf: Awaited<ReturnType<typeof globalFetch>>
    if (this.model === 'custom') {
      const { url, key, model } = db.hypaCustomSettings
      const base = url.trim()
      if (!base) throw new Error('Custom model requires a Custom Server URL')
      const endpoint = base.endsWith('/embeddings') ? base : appendLastPath(base, 'embeddings').toString()
      gf = await globalFetch(endpoint, {
        headers: key.trim() ? { Authorization: 'Bearer ' + key.trim() } : {},
        body: { input, ...(model.trim() ? { model: model.trim() } : {}) },
        ...(isLocalNetworkUrl(endpoint) ? { networkRoute: 'local_network' } : {}),
      })
    } else if (Object.hasOwn(openAIEmbeddingModels, this.model)) {
      gf = await globalFetch('https://api.openai.com/v1/embeddings', {
        headers: {
          Authorization: 'Bearer ' + db.supaMemoryKey?.trim(),
        },
        body: {
          input,
          model: openAIEmbeddingModels[this.model],
        },
      })
    } else if (this.model === 'voyage4large') {
      gf = await globalFetch('https://api.voyageai.com/v1/embeddings', {
        headers: { Authorization: 'Bearer ' + db.voyageApiKey.trim() },
        body: { input, model: 'voyage-4-large', input_type: inputType },
      })
    } else {
      throw new Error(`Unsupported model: ${this.model}`)
    }
    const body = gf.data as { data?: { embedding?: VectorArray }[] } | undefined
    if (!gf.ok || !body?.data) throw new Error(truncateErrorBody(gf.data))
    return body.data.map(item => {
      if (!item.embedding) throw new Error('No embeddings found in the response.')
      return item.embedding
    })
  }
  async addText(texts: string[], embed = (missing: string[]) => this.embedDocuments(missing)) {
    const db = getDatabase()
    const customModel = this.model === 'custom' && db.hypaCustomSettings.model.trim()
    const suffix = `|${this.model}${customModel ? '-' + customModel : ''}`
    const unseen = [...new Set(texts)].filter(text => !this.vectors.has(text))
    const cached = await getPersistedHypaVectors(unseen.map(text => text + suffix))
    const missing = unseen.filter((text, index) => {
      if (!cached[index]) return true
      this.vectors.set(text, cached[index].embedding)
      return false
    })
    if (missing.length) {
      const embeddings = await embed(missing)
      for (const [i, content] of missing.entries()) {
        const embedding = embeddings[i]
        await setPersistedHypaVector(content + suffix, { content, embedding })
        this.vectors.set(content, embedding)
      }
    }
    return texts.map(text => this.vectors.get(text))
  }
  async similaritySearch(query: string) {
    const results = await this.similaritySearchScored(query)
    return results.map(result => result[0])
  }
  async similaritySearchScored(query: string): Promise<[string, number][]> {
    await chunkEmbeddingInputs([query], tokenize)
    const embedding = (await this.getEmbeds(query))[0]
    return Array.from(this.vectors, ([text, vector]): [string, number] => [text, similarity(embedding, vector)]).sort(
      (a, b) => b[1] - a[1],
    )
  }
}

export function similarity(a: VectorArray, b: VectorArray) {
  let dot = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
  }
  return dot
}
export type VectorArray = number[] | Float32Array
export type memoryVector = { embedding: VectorArray; content: string }
