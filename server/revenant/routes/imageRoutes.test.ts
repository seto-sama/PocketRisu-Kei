import { encodeBinaryMessage, decodeBinaryMessage } from '../../../src/ts/network/binaryMessage'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { zip } from '../../../src/ts/process/zip'
import { createImageGenerationJobService } from '../imageGenerationJobService.js'
import { installImageGenerationJobRoutes } from './imageRoutes.js'

function createImageJobs(app: any, deps: any) {
    const service = createImageGenerationJobService({ logger: deps.logger })
    installImageGenerationJobRoutes(app, { ...deps, service })
    return service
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
        const routes = new Map<string, Function>()
        const app = {
            post: (path: string, ...handlers: Function[]) => routes.set(`POST ${path}`, handlers.at(-1)!),
            get: (path: string, handler: Function) => routes.set(`GET ${path}`, handler),
        }
        const upstream = vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }))
        vi.stubGlobal('fetch', upstream)
        const service = createImageJobs(app, {
            checkProxyAuth: async () => true,
            logger: { warn: vi.fn() },
        })
        const request = {
            query: { includeResult: '1' },
            body: {
                jobId: 'workflow-1:image-1',
                provider: 'novelai',
                spec: { apiKey: 'secret', body: { input: 'portrait' } },
            },
        }
        const first = responseRecorder()
        await routes.get('POST /api/image-generation/jobs')!(request, first)
        await service.jobs.get(request.body.jobId).runPromise

        const second = responseRecorder()
        await routes.get('POST /api/image-generation/jobs')!(request, second)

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
        const routes = new Map<string, Function>()
        const app = {
            post: (path: string, ...handlers: Function[]) => routes.set(`POST ${path}`, handlers.at(-1)!),
            get: (path: string, handler: Function) => routes.set(`GET ${path}`, handler),
        }
        const zipped = await createZip({ 'image.png': new Uint8Array([9, 8, 7]) })
        const upstream = vi.fn(async () => new Response(zipped, { status: 200 }))
        vi.stubGlobal('fetch', upstream)
        const service = createImageJobs(app, {
            checkProxyAuth: async () => true,
            logger: { warn: vi.fn() },
        })
        const settings = {
            sdProvider: 'novelai',
            NAIImgModel: 'nai-diffusion-3',
            NAIImgConfig: { width: 832, height: 1216, steps: 28 },
            NAII2I: false,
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
        const routes = new Map<string, Function>()
        const app = {
            post: (path: string, ...handlers: Function[]) => routes.set(`POST ${path}`, handlers.at(-1)!),
            get: (path: string, handler: Function) => routes.set(`GET ${path}`, handler),
        }
        const service = createImageJobs(app, {
            checkProxyAuth: async () => true,
            requireSyncClientId: () => true,
            logger: { warn: vi.fn() },
        })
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
            'POST /api/image-generation/jobs/:jobId/comfy/submitted',
        )!
        const completeRoute = routes.get(
            'POST /api/image-generation/jobs/:jobId/comfy/complete',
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
        const routes = new Map<string, Function>()
        const app = {
            post: (path: string, ...handlers: Function[]) => routes.set(`POST ${path}`, handlers.at(-1)!),
            get: (path: string, handler: Function) => routes.set(`GET ${path}`, handler),
        }
        vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
        })))
        const service = createImageJobs(app, {
            checkProxyAuth: async () => true,
            logger: { warn: vi.fn() },
        })
        const request = {
            body: {
                jobId: 'workflow-2:image-2',
                provider: 'novelai',
                spec: { apiKey: 'secret', body: { input: 'portrait' } },
            },
        }
        await routes.get('POST /api/image-generation/jobs')!(request, responseRecorder())
        service.abortAll()
        await service.jobs.get(request.body.jobId).runPromise

        expect(service.jobs.get(request.body.jobId).status).toBe('interrupted')
    })

    it('aborts a pending ComfyUI bridge when its workflow is cancelled', async () => {
        const routes = new Map<string, Function>()
        const app = {
            post: (path: string, ...handlers: Function[]) => routes.set(`POST ${path}`, handlers.at(-1)!),
            get: (path: string, handler: Function) => routes.set(`GET ${path}`, handler),
        }
        const service = createImageJobs(app, {
            checkProxyAuth: async () => true,
            logger: { warn: vi.fn() },
        })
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

describe('NovelAI effort level', () => {
    afterEach(() => vi.unstubAllGlobals())

    async function requestFor(model: string) {
        const zipped = await createZip({ 'image.png': new Uint8Array([1]) })
        const upstream = vi.fn(async () => new Response(zipped, { status: 200 }))
        vi.stubGlobal('fetch', upstream)
        const service = createImageGenerationJobService({ logger: { warn: vi.fn() } })
        const config = { width: 832, height: 1216, steps: 28, sampler: 'k_dpmpp_2m', cfg_rescale: 0.4, scale: 6 }
        await service.executeImageGeneration({
            jobId: `effort:${model}`,
            settings: { sdProvider: 'novelai', NAIImgModel: model, NAIImgConfig: config, NAII2I: false },
            apiKey: 'secret', prompt: 'portrait', negativePrompt: 'blur', seed: 1,
        })
        expect(config).toEqual({ width: 832, height: 1216, steps: 28, sampler: 'k_dpmpp_2m', cfg_rescale: 0.4, scale: 6 })
        return JSON.parse(String((upstream.mock.calls[0]?.[1] as RequestInit).body))
    }

    it('sends the fixed Medium values for every caller without touching saved High settings', async () => {
        const request = await requestFor('nai-diffusion-5-full-medium')
        expect(request.model).toBe('nai-diffusion-5-full-medium')
        expect(request.parameters).toMatchObject({
            steps: 14, sampler: 'k_euler_ancestral', cfg_rescale: 0, ucPreset: 0, scale: 6,
            negative_prompt: '',
            v4_negative_prompt: { caption: { base_caption: '' } },
        })
    })

    it('keeps the saved values for High', async () => {
        const request = await requestFor('nai-diffusion-5-full')
        expect(request.parameters).toMatchObject({
            steps: 28, sampler: 'k_dpmpp_2m', cfg_rescale: 0.4, ucPreset: 3, negative_prompt: 'blur',
        })
    })
})
