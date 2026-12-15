// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { hypaMemoryV3 } from './hypav3'
import { createHypaV3Preset } from './hypav3Preset'
import { requestChatData } from '../request/request'
import { reissueMessageIds } from '../../chatClone'
import { getMessagePromptIdentity } from '../../storage/messageIdentity'

const state = vi.hoisted(() => ({
    db: {} as any,
    embedQueries: vi.fn(async (contents: string[]) => contents.map(() => [1, 0])),
}))
vi.mock('src/ts/storage/database.svelte', () => ({ getDatabase: () => state.db, getCurrentCharacter: () => null }))
vi.mock('../request/request', () => ({
    requestChatData: vi.fn(() => {
        throw new Error('Summary started before registration')
    }),
}))
vi.mock('../request/modelPresetBinding', () => ({
    resolveChatModelBinding: () => ({
        kind: 'modelPreset',
        preset: {
            id: 'summary',
            name: 'Summary',
            userValues: {},
            profileSnapshot: { adapterKind: 'echo', schema: [], capabilities: [], auth: { kind: 'none' } },
        },
    }),
}))
vi.mock('src/ts/parser/chatML', () => ({ parseChatML: () => null }))
vi.mock('src/ts/parser/cbsParser', () => ({ risuChatParser: (text: string) => text }))
vi.mock('src/ts/stores.svelte', () => ({ overlayState: { hypaV3Progress: {} } }))
vi.mock('src/ts/storage/chatStorage', () => ({ saveChatToServer: vi.fn() }))
vi.mock('../revenant/auxiliary', () => ({
    resolveRecoverableAuxiliaryGenerations: async () => [],
    consumeRecoverableAuxiliaryGeneration: vi.fn(),
}))
vi.mock('../revenant', () => ({
    createRevenantOperation: (value: unknown) => value,
    isRevenantHypaV3SummaryOperation: () => true,
}))
vi.mock('./hypamemory', () => ({ HypaProcesser: class {} }))
vi.mock('./contextualEmbedding', () => ({ isContextModel: () => true, getContextProvider: vi.fn() }))
vi.mock('./hypaSelectionEmbedder', () => ({
    createClientHypaEmbedder: () => ({
        documents: async (chunks: { content: string }[]) =>
            chunks.map(chunk => (chunk.content.includes('match') ? [1, 0] : [0, 1])),
        queries: state.embedQueries,
    }),
}))

afterEach(() => vi.restoreAllMocks())

describe('Hypa planning before durable main registration', () => {
    it.each([
        { covered: 0, pending: true, experimental: true },
        { covered: 2, pending: true, experimental: false },
        { covered: 5, pending: false, experimental: false },
    ])('previews memory locally with $covered turns already summarized', async ({ covered, pending, experimental }) => {
        state.embedQueries.mockClear()
        state.db = {
            hypaV3PresetId: 0,
            hypaV3Presets: [
                createHypaV3Preset('Preview', {
                    useExperimentalImpl: experimental,
                    queryChatCount: 2,
                    maxChatsPerSummary: 2,
                    memoryTokensRatio: 0.3,
                    extraSummarizationRatio: 0,
                    enableSimilarityCorrection: true,
                    recentMemoryRatio: 0,
                    similarMemoryRatio: 1,
                }),
            ],
        }
        const chats = Array.from({ length: 10 }, (_, i) => ({
            role: 'assistant' as const,
            content: 'sample',
            memo: String(i),
        }))
        const summaries = covered
            ? [
                  {
                      text: 'saved summary',
                      isImportant: false,
                      chatMemos: chats.slice(0, covered).map(chat => chat.memo),
                  },
              ]
            : []
        const room = { hypaV3Data: { summaries } }
        const result = await hypaMemoryV3(
            chats,
            100,
            80,
            room as any,
            { chaId: 'test' } as any,
            { tokenizeChat: async () => 10 } as any,
            { preview: true },
        )

        expect(result.error).toBeUndefined()
        expect(result.summaryPending).toBe(pending)
        expect(result.chats[0].memo).toBe('supaMemory')
        if (covered) expect(result.chats[0].content).toContain('saved summary')
        expect(requestChatData).not.toHaveBeenCalled()
        expect(state.embedQueries).not.toHaveBeenCalled()
    })

    it.each([false, true])(
        'reuses branched memory when selected responses retain their provider IDs (experimental=%s)',
        async experimental => {
            vi.spyOn(console, 'log').mockImplementation(() => {})
            state.db = {
                hypaModel: 'openai3small',
                supaMemoryKey: 'test-key',
                hypaV3PresetId: 0,
                hypaV3Presets: [
                    createHypaV3Preset('Test', {
                        useExperimentalImpl: experimental,
                        queryChatCount: 2,
                        memoryTokensRatio: 0.3,
                        extraSummarizationRatio: 0,
                    }),
                ],
            }
            const source = {
                id: 'source',
                name: '',
                note: '',
                localLore: [],
                message: Array.from({ length: 8 }, (_, index) => ({
                    role: 'char' as const,
                    data: `message-${index}`,
                    chatId: `memo-${index}`,
                    swipes: [`message-${index}`],
                    swipeId: 0,
                    swipeMetadata: [{ chatId: `response-${index}` }],
                })),
                hypaV3Data: {
                    summaries: [
                        {
                            text: 'existing summary',
                            isImportant: false,
                            chatMemos: Array.from({ length: 5 }, (_, index) => `memo-${index}`),
                        },
                    ],
                },
            }
            const room = structuredClone(source)
            room.id = `branch-${experimental}`
            room.message = room.message.slice(0, 7)
            reissueMessageIds(
                room,
                source.message.map(message => message.chatId),
            )
            const chats = room.message.map(message => ({
                role: 'assistant' as const,
                content: message.data,
                ...getMessagePromptIdentity(message),
            }))
            const tokenizer = {
                tokenizeChat: async () => 10,
                getRevenantSpec: () => ({ tokenizer: 'tik', chatAdditionalTokens: 0 }),
            }
            const result = await hypaMemoryV3(chats, 70, 50, room, { chaId: 'character' } as any, tokenizer as any, {
                planServerExecution: true,
                deferredMemoryPrompt: '__memory__',
            })

            expect(result.error).toBeUndefined()
            expect(result.serverExecution?.startIdx).toBe(5)
            expect(result.serverExecution?.summaryRequests).toEqual([])
            expect(result.memory?.summaries).toEqual(room.hypaV3Data.summaries)
            expect(result.chats.slice(1).map(chat => chat.responseId)).toEqual(['response-5', 'response-6'])
        },
    )

    it.each(
        [false, true].flatMap(experimental =>
            ['voyageContext3', 'openai3small', 'custom'].map(model => ({ experimental, model })),
        ),
    )(
        'plans every summary without starting requests ($model, experimental=$experimental)',
        async ({ experimental, model }) => {
            vi.spyOn(console, 'log').mockImplementation(() => {})
            const hypaPreset = createHypaV3Preset('Test', {
                useExperimentalImpl: experimental,
                maxChatsPerSummary: 2,
                queryChatCount: 2,
                summarizationMaxConcurrent: 3,
                embeddingMaxConcurrent: 4,
                memoryTokensRatio: 0.3,
                extraSummarizationRatio: 0,
                recentMemoryRatio: 0.5,
                similarMemoryRatio: 0.5,
            })
            state.db = {
                hypaModel: model,
                voyageApiKey: 'test-key',
                supaMemoryKey: 'test-key',
                hypaCustomSettings: {
                    url: 'https://embedding.example/v1/embeddings',
                    key: 'test-key',
                    model: 'custom-model',
                },
                hypaV3Presets: [hypaPreset],
                hypaV3PresetId: 0,
            }
            const chats = [
                { role: 'assistant' as const, content: 'greeting' },
                ...Array.from({ length: 7 }, (_, index) => ({
                    role: 'user' as const,
                    content: `message-${index}`,
                    memo: `memo-${index}`,
                })),
            ]
            const tokenizer = {
                tokenizeChat: async () => 20,
                getRevenantSpec: () => ({ tokenizer: 'tik', chatAdditionalTokens: 0 }),
            }
            const result = await hypaMemoryV3(
                chats,
                190,
                100,
                { id: `room-${experimental}` } as any,
                { chaId: 'character' } as any,
                tokenizer as any,
                { planServerExecution: true, deferredMemoryPrompt: '__memory__' },
            )
            expect(result.error).toBeUndefined()
            expect(result.deferredRemoteSelection).toBe(true)
            expect(result.serverExecution?.summaryDispatch).toEqual({ maxConcurrent: 3 })
            expect(result.serverExecution).toMatchObject({
                embedding: { model },
                settings: {
                    embeddingMaxConcurrent: 4,
                    queryMode: experimental ? 'paragraph' : 'chat',
                },
            })
            const requests = result.serverExecution!.summaryRequests as any[]
            expect(requests.filter(request => request.purpose === 'memory')).toHaveLength(3)
            expect(requests[0].chatMemos).toEqual([null, 'memo-0'])
            expect(result.chats[0]).toMatchObject({ memo: 'supaMemory', content: '__memory__' })
            expect(requestChatData).not.toHaveBeenCalled()
        },
    )

    it.each([false, true])(
        'selects memory in the browser through the shared selection (experimental=%s)',
        async experimental => {
            vi.spyOn(console, 'log').mockImplementation(() => {})
            state.db = {
                hypaModel: 'openai3small',
                hypaV3PresetId: 0,
                hypaV3Presets: [
                    createHypaV3Preset('Test', {
                        useExperimentalImpl: experimental,
                        preserveOrphanedMemory: true,
                        memoryTokensRatio: 0.2,
                        recentMemoryRatio: 0,
                        similarMemoryRatio: 1,
                    }),
                ],
            }
            const room = {
                id: `local-${experimental}`,
                hypaV3Data: {
                    summaries: ['old match', 'other', 'recent'].map(text => ({
                        text,
                        chatMemos: [],
                        isImportant: false,
                    })),
                },
            }
            const tokenizer = {
                tokenizeChat: async () => 10,
                getRevenantSpec: () => ({ tokenizer: 'tik', chatAdditionalTokens: 0 }),
            }
            const result = await hypaMemoryV3(
                [{ role: 'user', content: 'question match', memo: 'm1' }],
                30,
                100,
                room as any,
                { chaId: 'character' } as any,
                tokenizer as any,
            )

            expect(result.error).toBeUndefined()
            expect(result.chats[0]).toEqual({
                role: 'system',
                memo: 'supaMemory',
                content: '<Past Events Summary>\nold match\n</Past Events Summary>',
            })
            expect(result.currentTokens).toBe(40)
            expect(result.memory?.metrics?.lastSimilarSummaries).toEqual([0])
        },
    )
})
