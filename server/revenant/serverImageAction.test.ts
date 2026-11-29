import { describe, expect, it, vi } from 'vitest'
import { createServerImageActions } from './serverImageAction.js'

describe('server image action persistence', () => {
    it('stores the requested name through the normal inlay asset path', async () => {
        const writeInlayFile = vi.fn()
        const kvSet = vi.fn()
        const imageGenerationJobService = {
            executeImageGeneration: vi.fn(async () => ({ image: Buffer.from('image') })),
            releaseResult: vi.fn(),
        }
        const { executeServerImageAction } = createServerImageActions({
            repository: {},
            appDataStore: {
                exportProjection: () => ({
                    imageGenerationPresets: [{ name: 'NovelAI', settings: { sdProvider: 'novelai' } }],
                    imageGenerationPresetId: 0,
                    apiKeyPool: {},
                }),
            },
            canonicalChatService: { commitServerMutation: vi.fn() },
            imageGenerationJobService,
            inlayService: {
                encodeInlayImageBuffer: async () => ({
                    ext: 'webp', buffer: Buffer.from('encoded'), width: 320, height: 400,
                }),
                normalizeInlayImageSettings: () => ({}),
                readInlayFile: vi.fn(),
                writeInlayFile,
            },
            getVips: vi.fn(),
            kvGet: vi.fn(),
            kvSet,
            onWorkflowUpdated: vi.fn(),
        })

        const result = await executeServerImageAction({
            workflow: {
                workflowId: 'workflow-1', characterId: 'character-1', roomId: 'room-1',
                context: { kind: 'chat-generation' },
            },
            action: {
                actionId: 'output.transform.image.generate:0',
                payload: { prompt: 'portrait', negativePrompt: '', name: 'Scene sketch' },
            },
        })

        expect(writeInlayFile).toHaveBeenCalledWith(
            expect.any(String), 'webp', Buffer.from('encoded'),
            expect.objectContaining({ name: 'Scene sketch', type: 'image', width: 320, height: 400 }),
        )
        const [metadataKey, metadataBytes] = kvSet.mock.calls[0]
        expect(metadataKey).toMatch(/^inlay_meta\//)
        expect(JSON.parse(metadataBytes.toString())).toMatchObject({
            charId: 'character-1', chatId: 'room-1',
            imageGeneration: { prompt: expect.any(String), negativePrompt: '', seed: expect.any(Number) },
        })
        expect(result.reference).toMatch(/^\{\{inlayed::.+\}\}$/)
        expect(imageGenerationJobService.releaseResult).toHaveBeenCalledWith(result.jobId)
    })
})
