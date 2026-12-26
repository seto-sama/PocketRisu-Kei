import { describe, expect, it, vi } from 'vitest'
import { createRemoteEmbedder, selectHypaMemory } from './hypaExecutor.js'

function recipe() {
  return {
    tokenizer: { tokenizer: 'tik', chatAdditionalTokens: 3 },
    embedding: { model: 'openai3small', apiKey: 'secret' },
    settings: {
      recentMemoryRatio: 0,
      similarMemoryRatio: 1,
      queryChatCount: 1,
      summaryChunkSeparator: '\\n\\n',
    },
    memory: { summaries: [] },
    chats: [
      { role: 'user', content: 'old', memo: 'old' },
      { role: 'user', content: 'query', memo: 'query' },
    ],
    startIdx: 1,
    currentTokens: 10,
    maxContextTokens: 100,
    availableMemoryTokens: 8,
    memoryTokens: 4,
    shouldReserveMemoryTokens: true,
  }
}

function embeddingResponse(init: RequestInit) {
  const body = JSON.parse(String(init.body))
  return new Response(
    JSON.stringify({
      data: body.input.map((_: string, index: number) => ({ embedding: [index, 1] })),
    }),
    {
      status: 200,
      headers: { 'content-type': 'application/json' },
    },
  )
}

describe('server HypaV3 selection executor', () => {
  it('splits the memory budget between important, recent, similar and random summaries', async () => {
    const input = recipe()
    const summaries = ['important', 'matching', 'other 1', 'other 2', 'other 3', 'latest'].map(text => ({
      text,
      chatMemos: [],
      isImportant: text === 'important',
    }))
    const result = await selectHypaMemory(
      {
        ...input,
        availableMemoryTokens: 20,
        settings: { ...input.settings, recentMemoryRatio: 0.25, similarMemoryRatio: 0.25 },
      },
      summaries,
      {
        tokenize: async () => 4,
        embedder: {
          documents: async chunks => chunks.map(({ content }) => (content === 'matching' ? [1, 0] : [0, 1])),
          queries: async () => [[1, 0]],
        },
      },
    )
    expect(result.currentTokens).toBe(10)
    expect(result.promptTokens).toBe(1)
    expect(result.memory.metrics).toMatchObject({
      lastImportantSummaries: [0],
      lastRecentSummaries: [5],
      lastSimilarSummaries: [1],
    })
    expect(result.memory.metrics.lastRandomSummaries).toHaveLength(2)
    expect(result.chatSequence[0].chat.content).toMatch(/important\n\nmatching\n\n.*latest/s)
    expect(result.chatSequence[1]).toEqual({ inputIndex: 1, inputMemo: 'query' })
  })

  it('builds whole-chat queries without setup markers and adds the correction summary', async () => {
    const input = recipe()
    const queries = vi.fn(async (items: string[]) => items.map(() => [1, 0]))
    await selectHypaMemory(
      {
        ...input,
        settings: { ...input.settings, queryChatCount: 2, queryMode: 'chat' },
        chats: [
          { role: 'assistant', content: 'greeting' },
          { role: 'system', content: '[Start a new chat]', memo: 'NewChat' },
          { role: 'user', content: 'first paragraph\n\nsecond paragraph' },
        ],
        querySummary: 'query summary',
      },
      [{ text: 'matching', chatMemos: ['a'], isImportant: false }],
      {
        tokenize: async () => 4,
        embedder: { documents: async () => [[1, 0]], queries },
      },
    )
    expect(queries).toHaveBeenCalledWith(['greeting', 'first paragraph\n\nsecond paragraph', 'query summary'])
  })

  it('uses the OpenAI embeddings endpoint for every remote embedding phase', async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => embeddingResponse(init))
    const controller = new AbortController()
    const embedder = createRemoteEmbedder(
      { model: 'openai3large', apiKey: 'openai-key' },
      { fetch: fetchMock, signal: controller.signal },
    )
    await embedder.documents([{ content: 'doc', summaryIndex: 0 }])
    await embedder.queries(['query'])
    expect(fetchMock).toHaveBeenCalledTimes(2)
    for (const [url, init] of fetchMock.mock.calls) {
      expect(url).toBe('https://api.openai.com/v1/embeddings')
      expect((init.headers as Record<string, string>).authorization).toBe('Bearer openai-key')
      expect(JSON.parse(String(init.body)).model).toBe('text-embedding-3-large')
      expect(init.signal).toBe(controller.signal)
    }
  })

  it('limits concurrent remote embedding batches', async () => {
    let active = 0
    let peak = 0
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      active++
      peak = Math.max(peak, active)
      await new Promise(resolve => setTimeout(resolve, 1))
      active--
      return embeddingResponse(init)
    })
    const embedder = createRemoteEmbedder(
      { model: 'openai3small', apiKey: 'key', maxConcurrent: 2 },
      { fetch: fetchMock },
    )
    await embedder.documents(
      Array.from({ length: 151 }, (_, index) => ({
        content: `doc-${index}`,
        summaryIndex: index,
      })),
    )
    expect(fetchMock).toHaveBeenCalledTimes(4)
    expect(peak).toBe(2)
  })
})
