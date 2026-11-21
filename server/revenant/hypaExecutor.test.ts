import { describe, expect, it, vi } from 'vitest'
import * as executorPkg from './hypaExecutor.js'

const { createRemoteEmbedder, createSummaryTokenCounter, selectHypaMemory } = executorPkg as {
    createRemoteEmbedder: (
        config: Record<string, unknown>,
        deps: Record<string, unknown>,
    ) => {
        documents: (items: Array<{ content: string, summaryIndex: number }>) => Promise<number[][]>
        queries: (items: string[]) => Promise<number[][]>
    }
    createSummaryTokenCounter: (
        spec: { tokenizer: string, chatAdditionalTokens: number },
    ) => Promise<(content: string) => Promise<number>>
    selectHypaMemory: (
        recipe: Record<string, any>,
        summaries: Array<Record<string, any>>,
        deps: Record<string, unknown>,
    ) => Promise<Record<string, any>>
}

function recipe() {
    return {
        tokenizer: { tokenizer: 'tik', chatAdditionalTokens: 0 },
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
        availableMemoryTokens: 2,
        memoryTokens: 4,
        shouldReserveMemoryTokens: true,
        randomSeed: 'stable',
    }
}

describe('server HypaV3 selection executor', () => {
    it.each([
        ['claude', 'Hello world', 5],
        ['tik', '안녕하세요, 세계! Hello world.', 11],
        ['llama', '안녕하세요, 세계! Hello world.', 11],
    ] as const)('counts %s prompts with the configured overhead', async (tokenizer, text, expected) => {
        const countTokens = await createSummaryTokenCounter({
            tokenizer,
            chatAdditionalTokens: 3,
        })

        expect(await countTokens(text)).toBe(expected)
    })

    it('selects important and semantically similar summaries and creates a resumable checkpoint', async () => {
        const summaries = [
            { text: 'important', chatMemos: ['a'], isImportant: true },
            { text: 'matching', chatMemos: ['b'], isImportant: false },
            { text: 'other', chatMemos: ['c'], isImportant: false },
        ]
        const result = await selectHypaMemory(recipe(), summaries, {
            tokenize: async () => 1,
            embedder: {
                documents: async () => [[1, 0], [0, 1]],
                queries: async () => [[1, 0]],
            },
        })

        expect(result.currentTokens).toBe(7)
        expect(result.memory.metrics.lastImportantSummaries).toEqual([0])
        expect(result.memory.metrics.lastSimilarSummaries).toEqual([1])
        expect(result.chatSequence[0].chat.content).toContain('important\n\nmatching')
        expect(result.chatSequence[1]).toEqual({ inputIndex: 1, inputMemo: 'query' })
    })

    it('keeps each chat as one query and includes the similarity correction summary', async () => {
        const input = recipe()
        input.settings = { ...input.settings, queryMode: 'chat' } as any
        input.chats[1].content = 'first paragraph\n\nsecond paragraph'
        const queries = vi.fn(async (items: string[]) => items.map(() => [1, 0]))
        await selectHypaMemory({ ...input, querySummary: 'query summary' }, [
            { text: 'matching', chatMemos: ['a'], isImportant: false },
        ], {
            tokenize: async () => 1,
            embedder: { documents: async () => [[1, 0]], queries },
        })
        expect(queries).toHaveBeenCalledWith(['first paragraph\n\nsecond paragraph', 'query summary'])
    })

    it('excludes chat setup markers before selecting recent query chats', async () => {
        const input = recipe()
        input.settings = { ...input.settings, queryChatCount: 2, queryMode: 'chat' } as any
        input.chats = [
            { role: 'system', content: '[Start a new chat]', memo: 'NewChat' },
            { role: 'assistant', content: 'greeting' },
            { role: 'user', content: 'question' },
        ]
        const queries = vi.fn(async (items: string[]) => items.map(() => [1, 0]))

        await selectHypaMemory(input, [
            { text: 'matching', chatMemos: ['a'], isImportant: false },
        ], {
            tokenize: async () => 1,
            embedder: { documents: async () => [[1, 0]], queries },
        })

        expect(queries).toHaveBeenCalledWith(['greeting', 'question'])
    })

    it('fails instead of ranking with missing embedding vectors', async () => {
        await expect(selectHypaMemory(recipe(), [
            { text: 'matching', chatMemos: ['a'], isImportant: false },
        ], {
            tokenize: async () => 1,
            embedder: { documents: async () => [[1, 0]], queries: async () => [] },
        })).rejects.toThrow('did not return a vector for every input')
    })

    it('uses the OpenAI embeddings endpoint for every remote embedding phase', async () => {
        const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
            const body = JSON.parse(String(init.body))
            return new Response(JSON.stringify({
                data: body.input.map((_: string, index: number) => ({ embedding: [index, 1] })),
            }), { status: 200, headers: { 'content-type': 'application/json' } })
        })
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
            const body = JSON.parse(String(init.body))
            return new Response(JSON.stringify({
                data: body.input.map(() => ({ embedding: [1, 0] })),
            }), { status: 200, headers: { 'content-type': 'application/json' } })
        })
        const embedder = createRemoteEmbedder(
            { model: 'openai3small', apiKey: 'key', maxConcurrent: 2 },
            { fetch: fetchMock },
        )

        await embedder.documents(Array.from({ length: 151 }, (_, index) => ({
            content: `doc-${index}`,
            summaryIndex: index,
        })))

        expect(fetchMock).toHaveBeenCalledTimes(4)
        expect(peak).toBe(2)
    })
})
