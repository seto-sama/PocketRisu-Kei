import {
  chunkEmbeddingInputs,
  groupSummaryChunks,
  openAIEmbeddingModels,
  remoteHypaModels,
  voyageContextModels,
} from '../../src/ts/process/memory/embeddingModels.ts'
import { getO200kEncoding } from '../openAIEncoding.js'
import { selectHypaSummaries } from '../../shared/hypaSelection.mjs'
import { createTokenEncoder } from '../../src/ts/tokenizerCore.ts'
import { loadTokenizerConfig } from '../tokenizerAssets.js'

const REMOTE_HYPA_MODELS = new Set(remoteHypaModels)
const encodeWithTokenizer = createTokenEncoder({
  loadTiktoken: async () => getO200kEncoding(),
  loadTokenizerConfig,
})

function createSummaryTokenCounter(spec) {
  const additional = Math.max(0, Number(spec.chatAdditionalTokens) || 0)
  return async content => (await encodeWithTokenizer(String(content), spec.tokenizer)).length + additional
}

async function requestJson(fetchImpl, url, headers, body, signal) {
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal,
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(`Embedding HTTP ${response.status}: ${JSON.stringify(data)}`)
  return data
}

function createRemoteEmbedder(config, deps = {}) {
  if (!REMOTE_HYPA_MODELS.has(config.model)) throw new Error(`Unsupported embedding model: ${config.model}`)
  const fetchImpl = deps.fetch || globalThis.fetch
  const sanitizeUrl = deps.sanitizeUrl || (value => value)
  const maxConcurrent = Number.isInteger(config.maxConcurrent) ? Math.max(1, config.maxConcurrent) : 1
  const contextModel = voyageContextModels[config.model]
  const count = async text => (await encodeWithTokenizer(text, config.tokenizer)).length
  let activeRequests = 0
  const requestQueue = []

  function drainRequestQueue() {
    while (activeRequests < maxConcurrent && requestQueue.length > 0) {
      const { task, resolve, reject } = requestQueue.shift()
      activeRequests++
      Promise.resolve()
        .then(task)
        .then(resolve, reject)
        .finally(() => {
          activeRequests--
          drainRequestQueue()
        })
    }
  }

  function runRequest(task) {
    return new Promise((resolve, reject) => {
      requestQueue.push({ task, resolve, reject })
      drainRequestQueue()
    })
  }

  async function standard(contents, inputType) {
    const batches = await chunkEmbeddingInputs(contents, count)
    const results = await Promise.all(
      batches.map(batch =>
        runRequest(async () => {
          let url
          let headers
          let body
          if (config.model === 'custom') {
            const base = String(config.customUrl || '').replace(/\/+$/, '')
            url = base.endsWith('/embeddings') ? base : `${base}/embeddings`
            url = sanitizeUrl(url)
            if (!url) throw new Error('Invalid custom embedding URL')
            headers = config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {}
            body = { input: batch, ...(config.customModel ? { model: config.customModel } : {}) }
          } else if (config.model === 'voyage4large') {
            url = 'https://api.voyageai.com/v1/embeddings'
            headers = { authorization: `Bearer ${config.apiKey}` }
            body = { input: batch, model: 'voyage-4-large', input_type: inputType }
          } else {
            url = 'https://api.openai.com/v1/embeddings'
            headers = { authorization: `Bearer ${config.apiKey}` }
            body = { input: batch, model: openAIEmbeddingModels[config.model] }
          }
          const data = await requestJson(fetchImpl, url, headers, body, deps.signal)
          if (!Array.isArray(data.data)) throw new Error('Embedding response has no data array')
          return data.data.map(item => item.embedding)
        }),
      ),
    )
    return results.flat()
  }

  async function contextual(inputs, inputType) {
    const batches = await chunkEmbeddingInputs(inputs, count)
    const results = await Promise.all(
      batches.map(batch =>
        runRequest(async () => {
          const data = await requestJson(
            fetchImpl,
            'https://api.voyageai.com/v1/contextualizedembeddings',
            { authorization: `Bearer ${config.apiKey}` },
            {
              model: contextModel,
              inputs: inputType === 'query' ? batch.map(text => [text]) : batch,
              input_type: inputType,
            },
            deps.signal,
          )
          if (!Array.isArray(data.data)) throw new Error('Contextual embedding response has no data array')
          return data.data.map(group => group.data.map(item => item.embedding))
        }),
      ),
    )
    return results.flat()
  }

  return {
    async documents(chunksWithParent) {
      if (!contextModel) {
        return standard(
          chunksWithParent.map(item => item.content),
          'document',
        )
      }
      const groups = groupSummaryChunks(chunksWithParent)
      const embedded = await contextual(
        groups.map(group => group.texts),
        'document',
      )
      const flattened = new Array(chunksWithParent.length)
      groups.forEach(({ indexes }, i) => {
        indexes.forEach((index, j) => {
          flattened[index] = embedded[i][j]
        })
      })
      return flattened
    },
    async queries(contents) {
      return contextModel ? (await contextual(contents, 'query')).map(group => group[0]) : standard(contents, 'query')
    },
  }
}

async function selectHypaMemory(recipe, summaries, deps = {}) {
  const tokenize = deps.tokenize || createSummaryTokenCounter(recipe.tokenizer)
  const embedder =
    deps.embedder ||
    createRemoteEmbedder(
      {
        ...recipe.embedding,
        tokenizer: recipe.tokenizer.tokenizer,
        maxConcurrent: recipe.settings.embeddingMaxConcurrent,
      },
      deps,
    )
  const selection = await selectHypaSummaries(recipe, summaries, { tokenize, embedder })
  return {
    currentTokens: selection.currentTokens,
    // The client already counted the message overhead with the placeholder.
    promptTokens: selection.promptTokens - recipe.tokenizer.chatAdditionalTokens,
    memory: {
      summaries,
      ...(recipe.memory.categories ? { categories: recipe.memory.categories } : {}),
      ...(recipe.memory.modalSettings ? { modalSettings: recipe.memory.modalSettings } : {}),
      metrics: selection.metrics,
    },
    chatSequence: [
      { chat: { role: 'system', content: selection.memoryText, memo: 'supaMemory' } },
      ...recipe.chats.slice(recipe.startIdx).map((chat, offset) => ({
        inputIndex: recipe.startIdx + offset,
        inputMemo: chat.memo,
      })),
    ],
  }
}

export { REMOTE_HYPA_MODELS, createRemoteEmbedder, selectHypaMemory }
