import { encodeBinaryMessage, decodeBinaryMessage } from '../../../src/ts/network/binaryMessage'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { zip } from '../../../src/ts/process/zip'
import { createImageGenerationJobService } from '../imageGenerationJobService.js'
import { installImageGenerationJobRoutes } from './imageRoutes.js'
import type { NAICharacterOptions } from '../../../src/ts/imageGeneration/options'

function createImageJobs() {
    const routes = new Map<string, Function>()
    const app = {
        post: (path: string, ...handlers: Function[]) => routes.set(`POST ${path}`, handlers.at(-1)!),
        get: (path: string, handler: Function) => routes.set(`GET ${path}`, handler),
    }
    const service = createImageGenerationJobService({ logger: { warn: vi.fn() } })
    installImageGenerationJobRoutes(app, {
        checkProxyAuth: async () => true,
        requireSyncClientId: () => true,
        service,
    })
    return { routes, service }
}

function responseRecorder() {
    return {
        statusCode: 200,
        set: vi.fn(),
        body: undefined as any,
        status(code: number) { this.statusCode = code; return this },
        send(body: any) { this.body = body; return this },
    }
}

async function createZip(entries: Record<string, Uint8Array>) {
    const output = new zip.Uint8ArrayWriter()
    const archive = new zip.ZipWriter(output, { useWebWorkers: false })
    for (const [name, data] of Object.entries(entries)) {
        await archive.add(name, new zip.Uint8ArrayReader(data), {
            compressionMethod: 0,
            useWebWorkers: false,
        })
    }
    await archive.close()
    return output.getData()
}

describe('Node image generation jobs', () => {
    afterEach(() => vi.unstubAllGlobals())

    it('shares the provider capacity while preserving idempotent job retries', () => {
        const service = createImageGenerationJobService({
            logger: { warn: vi.fn() },
            capacity: { maxActiveWorkflows: 1, maxActiveProviderJobs: 1 },
        })
        const input = {
            jobId: 'image-1',
            provider: 'comfyui',
            spec: { prompt: '', negativePrompt: '', seed: 1, bridgeId: 'device-1' },
        }
        const first = service.createJob(input)
        expect(service.createJob(input)).toBe(first)
        expect(() => service.createJob({ ...input, jobId: 'image-2' })).toThrow(expect.objectContaining({
            code: 'REVENANT_PROVIDER_CAPACITY',
            httpStatus: 429,
            details: { limit: 1 },
        }))
        service.abortAll()
    })

    it('keeps one NovelAI request for repeated deterministic job IDs', async () => {
        const upstream = vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }))
        vi.stubGlobal('fetch', upstream)
        const { routes, service } = createImageJobs()
        const request = {
            query: { includeResult: '1' },
            body: {
                jobId: 'workflow-1:image-1',
                provider: 'novelai',
                spec: { apiKey: 'secret', body: { input: 'portrait' } },
            },
        }
        const first = responseRecorder()
        await routes.get('POST /api/generation/images/kometes')!(request, first)
        await service.jobs.get(request.body.jobId).runPromise

        const second = responseRecorder()
        await routes.get('POST /api/generation/images/kometes')!(request, second)

        expect(upstream).toHaveBeenCalledTimes(1)
        const decoded = decodeBinaryMessage(second.body)
        expect([...decoded.bytes]).toEqual([1, 2, 3])
        expect(second.set).toHaveBeenCalledWith('content-type', 'application/octet-stream')
        expect(decoded.metadata).toMatchObject({
            jobId: request.body.jobId,
            status: 'completed',
            resultFormat: 'novelai-zip',
        })
    })

    it.each([
        ['unset', undefined, 832, 1216],
        ['portrait', 'portrait', 832, 1216],
        ['landscape', 'landscape', 1216, 832],
    ] as const)('builds a NovelAI request with %s orientation without changing saved dimensions', async (_name, orientation, width, height) => {
        const zipped = await createZip({ 'image.png': new Uint8Array([9, 8, 7]) })
        const upstream = vi.fn(async () => new Response(zipped, { status: 200 }))
        vi.stubGlobal('fetch', upstream)
        const service = createImageGenerationJobService({ logger: { warn: vi.fn() } })
        const settings = {
            sdProvider: 'novelai',
            NAIImgModel: 'nai-diffusion-4-5-full',
            NAIImgConfig: { width: 832, height: 1216, steps: 28 },
        }

        const result = await service.executeImageGeneration({
            jobId: 'workflow:image',
            settings,
            apiKey: 'secret',
            prompt: 'portrait (group), 0.6::artist:toriyama_akira::, 1.2::masterpiece::',
            negativePrompt: 'blur',
            seed: 42,
            orientation,
        })

        expect([...result.image]).toEqual([9, 8, 7])
        expect(settings.NAIImgConfig).toEqual({ width: 832, height: 1216, steps: 28 })
        const request = JSON.parse(String((upstream.mock.calls[0]?.[1] as RequestInit).body))
        expect(request).toMatchObject({
            input: 'portrait (group), 0.6::artist:toriyama_akira::, 1.2::masterpiece::',
            action: 'generate',
            parameters: {
                width, height,
                negative_prompt: 'blur', seed: 42, steps: 28,
                v4_prompt: {
                    caption: { base_caption: 'portrait (group), 0.6::artist:toriyama_akira::, 1.2::masterpiece::' },
                },
            },
        })
    })

    it('keeps ComfyUI local and accepts only the bound browser bridge result', async () => {
        const { routes, service } = createImageJobs()
        const result = service.executeImageGeneration({
            jobId: 'workflow:comfy',
            settings: { sdProvider: 'comfyui' },
            prompt: 'portrait',
            negativePrompt: 'blur',
            seed: 42,
            bridgeId: 'comfy-device-1',
        })
        const job = service.jobs.get('workflow:comfy')
        expect(service.publicJob(job)).toMatchObject({
            provider: 'comfyui',
            status: 'waiting_client',
            bridgeId: 'comfy-device-1',
            bridgeRequest: { prompt: 'portrait', negativePrompt: 'blur', seed: 42 },
        })
        expect(service.publicJob(job)).not.toHaveProperty('bridgeRequest.workflow')
        expect(service.publicJob(job)).not.toHaveProperty('bridgeRequest.baseUrl')

        const submittedRoute = routes.get(
            'POST /api/generation/images/kometes/:jobId/comfy/submitted',
        )!
        const completeRoute = routes.get(
            'POST /api/generation/images/kometes/:jobId/comfy/complete',
        )!
        const wrongDevice = responseRecorder()
        await submittedRoute({
            params: { jobId: 'workflow:comfy' },
            body: { bridgeId: 'comfy-device-2', promptId: 'prompt-1', clientId: 'client-1' },
        }, wrongDevice)
        expect(wrongDevice.statusCode).toBe(403)

        await submittedRoute({
            params: { jobId: 'workflow:comfy' },
            body: { bridgeId: 'comfy-device-1', promptId: 'prompt-1', clientId: 'client-1' },
        }, responseRecorder())
        await completeRoute({
            params: { jobId: 'workflow:comfy' },
            body: Buffer.from(encodeBinaryMessage({
                bridgeId: 'comfy-device-1',
                promptId: 'prompt-1',
                resultFormat: 'png',
            }, Uint8Array.of(9, 8, 7))),
        }, responseRecorder())

        expect([...((await result).image)]).toEqual([9, 8, 7])
        expect(job.status).toBe('completed')
    })

    it('aborts active jobs at the Node process boundary', async () => {
        vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
        })))
        const { routes, service } = createImageJobs()
        const request = {
            body: {
                jobId: 'workflow-2:image-2',
                provider: 'novelai',
                spec: { apiKey: 'secret', body: { input: 'portrait' } },
            },
        }
        await routes.get('POST /api/generation/images/kometes')!(request, responseRecorder())
        service.abortAll()
        await service.jobs.get(request.body.jobId).runPromise

        expect(service.jobs.get(request.body.jobId).status).toBe('interrupted')
    })

    it('aborts a pending ComfyUI bridge when its workflow is cancelled', async () => {
        const service = createImageGenerationJobService({ logger: { warn: vi.fn() } })
        const result = service.executeImageGeneration({
            jobId: 'workflow-cancel:image',
            settings: { sdProvider: 'comfyui', comfyConfig: { timeout: 120 } },
            prompt: 'portrait',
            negativePrompt: '',
            seed: 42,
            bridgeId: 'comfy-device-1',
        })

        await service.abortWorkflow('workflow-cancel')

        await expect(result).rejects.toThrow('Image generation workflow was terminated')
        expect(service.jobs.get('workflow-cancel:image').status).toBe('interrupted')
    })
})

describe('NovelAI image requests', () => {
    afterEach(() => vi.unstubAllGlobals())

    async function requestFor(
        model: string,
        options: {
            mode?: 'reference' | 'vibe'
            preciseReferences?: Array<{ config: Record<string, unknown>; imageBase64: string }>
            vibeReferences?: unknown[]
            legacyI2I?: boolean
            prompt?: string
            negativePrompt?: string
        } & NAICharacterOptions = {},
    ) {
        const zipped = await createZip({ 'image.png': new Uint8Array([1]) })
        const upstream = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(zipped, { status: 200 }))
        vi.stubGlobal('fetch', upstream)
        const service = createImageGenerationJobService({ logger: { warn: vi.fn() } })
        const config = Object.freeze({
            width: 832, height: 1216, steps: 28, sampler: 'k_dpmpp_2m', cfg_rescale: 0.4, scale: 6,
        })
        await service.executeImageGeneration({
            jobId: `novelai:${model}`,
            settings: { sdProvider: 'novelai', NAIImgModel: model, NAIImgConfig: config, NAII2I: options.legacyI2I },
            apiKey: 'secret', prompt: options.prompt ?? 'portrait', negativePrompt: options.negativePrompt ?? 'blur', seed: 1,
            references: { mode: options.mode, preciseReferences: options.preciseReferences, vibeReferences: options.vibeReferences },
            characters: options.characters,
            use_coords: options.use_coords,
        })
        return JSON.parse(String((upstream.mock.calls[0]?.[1] as RequestInit).body))
    }

    it('sends >>position|tags<< sections as character prompts paired with negative sections', async () => {
        const request = await requestFor('nai-diffusion-5-full', {
            prompt: '2girls, >><<, >>A1|red hair<<, >>blue hair, smile,<<, outdoors',
            negativePrompt: 'blur, >>ignored<<, >>hat<<',
        })
        const centers = [{ x: 0.056, y: 0.056 }, { x: 0.5, y: 0.5 }]
        expect(request.input).toBe('2girls, outdoors')
        expect(request.parameters).toMatchObject({
            negative_prompt: 'blur',
            use_coords: true,
            characterPrompts: [
                { prompt: 'red hair', uc: 'hat', center: centers[0], enabled: true },
                { prompt: 'blue hair, smile', uc: '', center: centers[1], enabled: true },
            ],
            v4_prompt: {
                caption: { base_caption: '2girls, outdoors', char_captions: [
                    { char_caption: 'red hair', centers: [centers[0]] },
                    { char_caption: 'blue hair, smile', centers: [centers[1]] },
                ] },
                use_coords: true,
            },
            v4_negative_prompt: { caption: { base_caption: 'blur', char_captions: [
                { char_caption: 'hat', centers: [centers[0]] },
                { char_caption: '', centers: [centers[1]] },
            ] } },
        })

        const v45 = await requestFor('nai-diffusion-4-5-full', { prompt: '>>D7|red hair<<' })
        expect(v45.parameters.characterPrompts[0].center).toEqual({ x: 0.3, y: 0.7 })
    })

    it('uses fixed Medium settings, clears negatives and merges characters beyond the limit', async () => {
        const request = await requestFor('nai-diffusion-5-full-medium', {
            prompt: 'outdoors',
            characters: Array.from({ length: 7 }, (_, index) => ({ prompt: `person ${index}`, negative: 'hat', x: 0, y: 0 })),
        })
        expect(request.model).toBe('nai-diffusion-5-full-medium')
        expect(request.parameters).toMatchObject({
            steps: 14, sampler: 'k_euler_ancestral', cfg_rescale: 0, ucPreset: 0, scale: 6,
            negative_prompt: '',
            v4_negative_prompt: { caption: { base_caption: '' } },
        })
        expect(request.input).toBe('outdoors, person 6')
        expect(request.parameters.characterPrompts).toHaveLength(6)
        expect(request.parameters.characterPrompts.every(character => character.uc === '')).toBe(true)
        expect(request.parameters.v4_negative_prompt.caption.char_captions.every(character => character.char_caption === '')).toBe(true)
    })

    it('uses structured prompts and continuous coordinates ahead of inline sections', async () => {
        const request = await requestFor('nai-diffusion-4-5-full', {
            prompt: 'outdoors, >>A1|inline character<<', negativePrompt: 'blur, >>inline negative<<',
            characters: [
                { prompt: 'red hair', negative: 'hat', x: 0.224, y: 0.9 },
                { prompt: 'blue hair', x: 0, y: 0 },
            ],
        })
        const centers = [{ x: 0.224, y: 0.9 }, { x: 0, y: 0 }]
        expect(request.input).toBe('outdoors')
        expect(request.parameters).toMatchObject({
            negative_prompt: 'blur', use_coords: true,
            characterPrompts: [
                { prompt: 'red hair', uc: 'hat', center: centers[0], enabled: true },
                { prompt: 'blue hair', uc: '', center: centers[1], enabled: true },
            ],
            v4_prompt: { use_coords: true, use_order: true, caption: { char_captions: [
                { char_caption: 'red hair', centers: [centers[0]] },
                { char_caption: 'blue hair', centers: [centers[1]] },
            ] } },
            v4_negative_prompt: { caption: { char_captions: [
                { char_caption: 'hat', centers: [centers[0]] },
                { char_caption: '', centers: [centers[1]] },
            ] } },
        })
    })

    it.each([
        { characters: [{ prompt: 'smile', x: 0, y: 0 }], expected: false },
        { characters: [{ prompt: 'smile', x: 0.3, y: 0 }], use_coords: false, expected: false },
        { characters: [{ prompt: 'smile', x: 0, y: 0 }], use_coords: true, expected: true },
    ])('honors automatic and explicit coordinate modes %j', async ({ expected, ...options }) => {
        const request = await requestFor('nai-diffusion-5-full', options)
        expect(request.parameters.use_coords).toBe(expected)
        expect(request.parameters.v4_prompt.use_coords).toBe(expected)
    })

    it('uses an explicit empty character list to clear inline sections', async () => {
        const { parameters } = await requestFor('nai-diffusion-5-full', {
            prompt: '>>A1|smile<<', negativePrompt: '>>hat<<', characters: [],
        })
        expect(parameters).toMatchObject({
            use_coords: false, characterPrompts: [],
            v4_prompt: { use_coords: false, caption: { char_captions: [] } },
            v4_negative_prompt: { caption: { char_captions: [] } },
        })
    })

    it('keeps the saved values for High', async () => {
        const request = await requestFor('nai-diffusion-5-full')
        expect(request.parameters).toMatchObject({
            steps: 28, sampler: 'k_dpmpp_2m', cfg_rescale: 0.4, ucPreset: 3, negative_prompt: 'blur',
        })
    })

    it.each(['nai-diffusion-5-full', 'nai-diffusion-5-full-medium', 'nai-diffusion-5-curated'])('sends each reference’s settings for %s and ignores the legacy I2I flag', async model => {
        const request = await requestFor(model, {
            mode: 'reference',
            legacyI2I: true,
            preciseReferences: [
                { config: { type: 'character', strength: 4.25, fidelity: 0.2, preferSameOutfit: true }, imageBase64: 'one' },
                { config: { type: 'outfit', strength: 2.5, fidelity: 0.8 }, imageBase64: 'two' },
                { config: { type: 'character&style', strength: -0.5, fidelity: 0.6, preferSameOutfit: false }, imageBase64: 'three' },
                { config: { type: 'character&style', strength: 0.9 }, imageBase64: 'four' },
            ],
        })
        expect(request.action).toBe('generate')
        expect(request.parameters).toMatchObject({
            director_reference_images: ['one', 'two', 'three', 'four'],
            director_reference_descriptions: [
                { caption: { base_caption: 'character_mainoutfit' } },
                { caption: { base_caption: 'costume' } },
                { caption: { base_caption: 'character&style_anyoutfit' } },
                { caption: { base_caption: 'character&style' } },
            ],
            director_reference_information_extracted: [1, 1, 1, 1],
            director_reference_strength_values: [4.25, 2.5, -0.5, 0.9],
            director_reference_secondary_strength_values: [0, 0, 0, 0],
        })
        expect(request.parameters).not.toHaveProperty('image')
        expect(request.parameters).not.toHaveProperty('strength')
        expect(request.parameters).not.toHaveProperty('noise')
        expect(request.parameters).not.toHaveProperty('extra_noise_seed')
    })

    it('keeps the V4.5 reference format and clamps strength to its supported range', async () => {
        const { parameters } = await requestFor('nai-diffusion-4-5-full', {
            mode: 'reference',
            preciseReferences: [{
                config: { type: 'character&style', preferSameOutfit: false, strength: 3.5, fidelity: 0.7 },
                imageBase64: 'reference-image',
            }],
        })

        expect(parameters).toMatchObject({
            director_reference_images: ['reference-image'],
            director_reference_descriptions: [{ caption: { base_caption: 'character&style' } }],
            director_reference_strength_values: [1],
            director_reference_secondary_strength_values: [0.7],
        })
    })

    it('sends only the V4.5 vibe encodings with their individual strengths', async () => {
        const vibeReferences = [
            {
                informationExtracted: 1, strength: 0.35,
                data: { encodings: { 'v4-5full': {
                    first: { encoding: 'vibe-one-2', params: { information_extracted: 2 } },
                    second: { encoding: 'vibe-one-1', params: { information_extracted: 1 } },
                } } },
            },
            {
                strength: 0.8,
                data: { encodings: { 'v4-5full': {
                    only: { encoding: 'vibe-two', params: { information_extracted: 3 } },
                } } },
            },
            {
                strength: 0.5,
                data: { encodings: { v4full: {
                    other: { encoding: 'vibe-other-model', params: { information_extracted: 1 } },
                } } },
            },
        ]
        const references = { mode: 'vibe' as const, vibeReferences }
        const request = await requestFor('nai-diffusion-4-5-full', references)
        expect(request.parameters).toMatchObject({
            reference_image_multiple: ['vibe-one-1', 'vibe-two'],
            reference_strength_multiple: [0.35, 0.8],
        })

        const v5Request = await requestFor('nai-diffusion-5-full', references)
        expect(v5Request.parameters.reference_image_multiple).toEqual([])
        expect(v5Request.parameters.reference_strength_multiple).toEqual([])
    })

    it('sends at most 16 precise references', async () => {
        const preciseReferences = Array.from({ length: 17 }, (_, index) => ({
            config: { type: 'style', strength: 1, fidelity: 1 },
            imageBase64: `reference-${index}`,
        }))
        const request = await requestFor('nai-diffusion-5-full', {
            mode: 'reference',
            preciseReferences,
        })

        expect(request.parameters.director_reference_images).toHaveLength(16)
        expect(request.parameters.director_reference_images[15]).toBe('reference-15')
    })
})
