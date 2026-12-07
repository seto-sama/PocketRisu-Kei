import { describe, expect, it, vi } from 'vitest'
import Vips from 'wasm-vips'
import { createServerImageActions } from './serverImageAction.js'

type PreciseReferencePayload = {
    config: { type: string; strength: number }
    imageBase64: string
}

function createEntityStore({ settings = {}, collections = {}, characters = [] }: any) {
    const getEntity = vi.fn((target: any) => {
        if (target.kind === 'settings') return settings
        if (target.kind === 'collection') return collections[target.field]
        if (target.kind === 'character') return characters.find((character: any) => character.chaId === target.id)
        return undefined
    })
    return { getEntity }
}

describe('server image actions', () => {
    it('forwards structured image options and stores the named inlay result', async () => {
        const writeInlayFile = vi.fn()
        const kvSet = vi.fn()
        const imageGenerationJobService = {
            executeImageGeneration: vi.fn(async () => ({ image: Buffer.from('image') })),
            releaseResult: vi.fn(),
        }
        const appDataStore = createEntityStore({
            settings: { apiKeyPool: {}, imageGenerationPresetId: 0, imageReferencePresetIds: [] },
            collections: {
                imageGenerationPresets: [{ name: 'NovelAI', settings: { sdProvider: 'novelai' } }],
                imageReferencePresets: [],
            },
        })
        const { executeServerImageAction } = createServerImageActions({
            repository: {},
            appDataStore,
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
                payload: { prompt: 'portrait', negativePrompt: '', name: 'Scene sketch',
                    characters: [{ prompt: '(red hair:1.2)', negative: 'hat', x: 0.224, y: 2 }], use_coords: false },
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
        expect(imageGenerationJobService.executeImageGeneration).toHaveBeenCalledWith(expect.objectContaining({
            characters: [{ prompt: '1.2::red hair::', negative: 'hat', x: 0.224, y: 0.9 }], use_coords: false,
        }))
    })

    it('prepares global and chat references using the selected image source and skips incomplete rows', async () => {
        const vips = await Vips()
        function createImage(width: number, height: number) {
            const pixels = vips.Image.black(width, height, { bands: 4 })
            const source = pixels.copy({ interpretation: vips.Interpretation.srgb })
            try {
                return Buffer.from(source.writeToBuffer('.png'))
            } finally {
                source.delete()
                pixels.delete()
            }
        }
        const landscape = createImage(24, 10)
        const portrait = createImage(10, 24)
        const assets: Record<string, Buffer> = {
            'assets/default.png': landscape,
            'assets/uploaded.png': portrait,
            'assets/retained.png': portrait,
        }
        const generate = vi.fn(async (_input: { references: { preciseReferences: PreciseReferencePayload[] } }) => ({ image: landscape }))
        const appDataStore = createEntityStore({
            settings: { apiKeyPool: {}, imageGenerationPresetId: 0, imageReferencePresetIds: ['global'] },
            collections: {
                imageGenerationPresets: [{ settings: {
                    sdProvider: 'novelai', NAIImgModel: 'nai-diffusion-5-curated',
                } }],
                imageReferencePresets: [
                    { id: 'global', mode: 'reference', preciseReferences: [
                        { id: 'default', useCharacterImage: true, type: 'character', strength: 1, fidelity: 1 },
                    ] },
                    { id: 'chat', mode: 'reference', preciseReferences: [
                        { id: 'a', image: 'assets/uploaded.png', type: 'style', strength: 3, fidelity: 0.2 },
                        { id: 'b', type: 'character', strength: 1, fidelity: 1 },
                        { id: 'c', image: 'assets/missing.png', type: 'outfit', strength: 2, fidelity: 0.4 },
                        { id: 'd', image: 'assets/retained.png', useCharacterImage: true, type: 'character&style', strength: 4, fidelity: 0.7 },
                    ] },
                ],
            },
            characters: [{
                chaId: 'character-1', image: 'assets/default.png',
                chats: [{ id: 'room-1', imageReferencePresetIds: ['chat'] }],
            }],
        })
        const { executeServerImageAction } = createServerImageActions({
            repository: {},
            appDataStore,
            imageGenerationJobService: { executeImageGeneration: generate, releaseResult: vi.fn() },
            inlayService: {
                encodeInlayImageBuffer: async () => ({ ext: 'png', buffer: landscape, width: 24, height: 10 }),
                normalizeInlayImageSettings: () => ({}),
                writeInlayFile: vi.fn(),
            },
            getVips: async () => vips,
            kvGet: (key: string) => assets[key],
            kvSet: vi.fn(),
        })

        await executeServerImageAction({
            workflow: { workflowId: 'workflow-1', characterId: 'character-1', roomId: 'room-1' },
            action: { actionId: 'image', payload: { prompt: 'portrait' } },
        })

        const [{ references }] = generate.mock.calls[0]
        expect(references.preciseReferences).toMatchObject([
            { config: { type: 'character', strength: 1 } },
            { config: { type: 'style', strength: 3 } },
            { config: { type: 'character&style', strength: 4 } },
        ])
        const expectedAspects = [24 / 10, 10 / 24, 24 / 10]
        expect(appDataStore.getEntity.mock.calls.map(([target]: [any]) => target)).toEqual([
            { kind: 'settings' },
            { kind: 'collection', field: 'imageGenerationPresets' },
            { kind: 'collection', field: 'imageReferencePresets' },
            { kind: 'character', id: 'character-1' },
        ])
        for (const [index, reference] of references.preciseReferences.entries()) {
            const prepared = vips.Image.newFromBuffer(Buffer.from(reference.imageBase64, 'base64'))
            try {
                expect([prepared.width % 64, prepared.height % 64]).toEqual([0, 0])
                expect(Math.min(prepared.width, prepared.height)).toBeGreaterThanOrEqual(256)
                expect(prepared.width * prepared.height).toBeLessThanOrEqual(1024 ** 2)
                expect(prepared.width / prepared.height).toBeCloseTo(expectedAspects[index], 1)
                expect(prepared.hasAlpha()).toBe(true)
            } finally {
                prepared.delete()
            }
        }
    })
})
