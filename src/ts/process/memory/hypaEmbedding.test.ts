import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getPersistedHypaVectors, HypaProcesser, setPersistedHypaVector, hypaVectorCache } from './hypamemory'
import { readPersistentJsonBatch } from 'src/ts/storage/persistentKv'
import { globalFetch } from 'src/ts/globalApi.svelte'
import { createClientHypaEmbedder } from './hypaSelectionEmbedder'
import { TaskConcurrencyLimiter } from './taskConcurrencyLimiter'
import { chunkEmbeddingInputs } from './embeddingModels'

vi.mock('../../tokenizer', () => ({
  countTokens: async (text: string) => text.length,
  tokenize: async (text: string) => text.length,
}))
const state = vi.hoisted(() => ({ db: {} as Partial<import('../../storage/database.svelte').Database> }))
vi.mock('src/ts/storage/database.svelte', () => ({ getDatabase: () => state.db }))
vi.mock('src/ts/globalApi.svelte', () => ({ globalFetch: vi.fn() }))
const storage = vi.hoisted(() => ({ hypaMetadata: vi.fn(), removeCacheKeys: vi.fn() }))
vi.mock('src/ts/storage/client', () => ({ forageStorage: storage }))
vi.mock('src/ts/storage/persistentKv', async importOriginal => ({
  ...(await importOriginal<typeof import('src/ts/storage/persistentKv')>()),
  makeHashedStorageKey: vi.fn(async (_prefix: string, key: string) => key),
  readPersistentJsonBatch: vi.fn(async () => new Map()),
  writePersistentJson: vi.fn(async () => undefined),
}))
vi.mock('src/ts/network/localNetwork', () => ({ isLocalNetworkUrl: vi.fn(() => false) }))
vi.mock('src/ts/util', () => ({
  appendLastPath: (base: string, path: string) => `${base}/${path}`,
}))

describe('Hypa embedding infrastructure', () => {
  beforeEach(() => {
    hypaVectorCache.clear()
    vi.clearAllMocks()
    state.db = {
      hypaModel: 'custom',
      hypaCustomSettings: { url: '', key: '', model: '' },
      supaMemoryKey: '',
      voyageApiKey: '',
    }
  })
  const embedder = () => createClientHypaEmbedder(new TaskConcurrencyLimiter({ maxConcurrentTasks: 1 }), 'tik')

  it('bounds the shared vector cache without losing persisted embeddings', async () => {
    for (let index = 0; index < 600; index++) {
      await setPersistedHypaVector(String(index), { content: String(index), embedding: [1, 0] })
    }
    expect(hypaVectorCache.size).toBeLessThan(600)
    expect(hypaVectorCache.has('0')).toBe(false)
    vi.mocked(readPersistentJsonBatch).mockResolvedValueOnce(
      new Map([['0', { key: '0', value: { content: '0', embedding: [1, 0] } }]]),
    )
    expect(await getPersistedHypaVectors(['0'])).toEqual([{ content: '0', embedding: [1, 0] }])
    hypaVectorCache.clear()
    const keys = Array.from({ length: 600 }, (_, index) => String(index))
    vi.mocked(readPersistentJsonBatch).mockResolvedValueOnce(
      new Map(keys.map(key => [key, { key, value: { content: key, embedding: [1, 0] } }])),
    )
    const loaded = await getPersistedHypaVectors(keys)
    expect(loaded.map(vector => vector?.content)).toEqual(keys)
    expect(hypaVectorCache.size).toBeLessThan(keys.length)
    expect(hypaVectorCache.has('0')).toBe(false)
  })

  it('reads only memory misses in one batch, preserves order, and rejects mismatched stored keys', async () => {
    const warm = { content: 'warm', embedding: [1, 0] }
    const persisted = { content: 'persisted', embedding: [0, 1] }
    hypaVectorCache.set('warm', warm)
    vi.mocked(readPersistentJsonBatch).mockResolvedValueOnce(
      new Map([
        ['wrong', { key: 'other', value: warm }],
        ['persisted', { key: 'persisted', value: persisted }],
      ]),
    )
    expect(await getPersistedHypaVectors(['persisted', 'warm', 'missing', 'wrong', 'persisted'])).toEqual([
      persisted,
      warm,
      undefined,
      undefined,
      persisted,
    ])
    expect(readPersistentJsonBatch).toHaveBeenCalledTimes(1)
    expect(vi.mocked(readPersistentJsonBatch).mock.calls[0][0]).toEqual(['persisted', 'missing', 'wrong'])
    vi.mocked(readPersistentJsonBatch).mockClear()
    expect(await getPersistedHypaVectors(['warm', 'persisted'])).toEqual([warm, persisted])
    expect(await getPersistedHypaVectors([])).toEqual([])
    expect(readPersistentJsonBatch).not.toHaveBeenCalled()
  })

  it('shares the vector cache between the processor and the selection embedder', async () => {
    state.db.hypaCustomSettings.url = 'https://embedding.test'
    const processor = new HypaProcesser()
    const vectors = { a: [1, 0], b: [0, 1], c: [1, 1] }
    vi.mocked(globalFetch).mockImplementation(async (_, { body }) => {
      const { input } = body as { input: (keyof typeof vectors)[] }
      return { ok: true, status: 200, headers: {}, data: { data: input.map(text => ({ embedding: vectors[text] })) } }
    })
    expect(await processor.addText(['a', 'b', 'a'])).toEqual([vectors.a, vectors.b, vectors.a])
    const chunks = ['b', 'c', 'a'].map((content, summaryIndex) => ({ content, summaryIndex }))
    expect(await embedder().documents(chunks)).toEqual([vectors.b, vectors.c, vectors.a])
    expect(vi.mocked(globalFetch).mock.calls.map(([, request]) => request.body)).toEqual([
      { input: ['a', 'b'] },
      { input: ['c'] },
    ])
  })

  it('bounds document and query embedding together by the configured concurrency', async () => {
    state.db.hypaCustomSettings.url = 'https://embedding.test'
    let active = 0
    let peak = 0
    vi.mocked(globalFetch).mockImplementation(async (_url, init) => {
      active++
      peak = Math.max(peak, active)
      await new Promise(resolve => setTimeout(resolve, 1))
      active--
      return {
        ok: true,
        headers: {},
        status: 200,
        data: { data: (init.body as { input: string[] }).input.map(() => ({ embedding: [1, 0] })) },
      }
    })
    const selectionEmbedder = embedder()
    await Promise.all([
      selectionEmbedder.documents([{ content: 'document', summaryIndex: 0 }]),
      selectionEmbedder.queries(['query']),
    ])
    expect(globalFetch).toHaveBeenCalledTimes(2)
    expect(peak).toBe(1)
  })

  it('keeps contextual groups intact at the token limit', async () => {
    const count = async (text: string) => Number(text)
    const group = ['50000', '60000']
    expect(await chunkEmbeddingInputs([group, ['1']], count)).toEqual([[group], [['1']]])
    expect(await chunkEmbeddingInputs([...group, '1'], count)).toEqual([group, ['1']])
    await expect(chunkEmbeddingInputs([['110000', '1']], count)).rejects.toThrow('request limit')
  })

  it('keeps a separate contextual vector for each repeated chunk', async () => {
    state.db.hypaModel = 'voyageContext4'
    state.db.voyageApiKey = 'test'
    vi.mocked(globalFetch).mockImplementation(async (_url, init) => {
      const { inputs } = init.body as { inputs: string[][] }
      return {
        ok: true,
        status: 200,
        headers: {},
        data: {
          data: inputs.map(group => ({ data: group.map((_, position) => ({ embedding: [position, group.length] })) })),
        },
      }
    })
    const chunks = [
      { content: 'same', summaryIndex: 0 },
      { content: 'same', summaryIndex: 0 },
      { content: 'same', summaryIndex: 1 },
    ]
    const expected = [
      [0, 2],
      [1, 2],
      [0, 1],
    ]
    expect(await embedder().documents(chunks)).toEqual(expected)
    expect(await embedder().queries(['query'])).toEqual([[0, 1]])
    expect(vi.mocked(globalFetch).mock.calls.map(([, init]) => init.body)).toMatchObject([
      { model: 'voyage-context-4', input_type: 'document', inputs: [['same', 'same'], ['same']] },
      { model: 'voyage-context-4', input_type: 'query', inputs: [['query']] },
    ])
    vi.mocked(globalFetch).mockClear()
    expect(await embedder().documents(chunks)).toEqual(expected)
    expect(globalFetch).not.toHaveBeenCalled()
  })
})
