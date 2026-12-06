import { Uint8ArrayReader, ZipReader } from '../utils/zip.js';
import { orientImageDimensions } from '../../src/ts/imageGeneration/orientation.ts';
import { getNAIImageFixedSettings } from '../../src/ts/imageGeneration/novelaiEffort.ts';
import {
    MAX_NAI_CHARACTERS,
    characterPositionCenter,
    parseCharacterPrompts,
} from '../../src/ts/imageGeneration/characterPrompts.ts';
import {
    MAX_NAI_REFERENCES,
    getNAIPreciseReferenceVersion,
    getNAIPreferSameOutfit,
    getNAIReferenceStrength,
    getNAIReferenceType,
    getNAIVibeEncoding,
} from '../../src/ts/imageGeneration/novelaiReference.ts';

import {
    MAX_IMAGE_RESULT_BYTES as MAX_RESULT_BYTES,
} from './protocol.js';
import {
    REVENANT_CAPACITY,
    createProviderCapacityError,
} from './capacity.js';
const MAX_RETAINED_RESULT_BYTES = 512 * 1024 * 1024;
const RETENTION_MS = 10 * 60 * 1000;
const COMFY_RECONNECT_GRACE_MS = 30_000;
const NOVELAI_TIMEOUT_MS = 5 * 60 * 1000;
const ACTIVE_JOB_STATUSES = new Set(['queued', 'waiting_client', 'generating']);

function createImageGenerationJobService({
    logger = console,
    capacity = REVENANT_CAPACITY,
    countActiveProviderJobs,
} = {}) {
    const jobs = new Map();
    const countActiveJobs = () => {
        let count = 0;
        for (const job of jobs.values()) {
            if (ACTIVE_JOB_STATUSES.has(job.status)) count += 1;
        }
        return count;
    };
    const currentProviderLoad = countActiveProviderJobs || countActiveJobs;

    const publicJob = job => ({
        jobId: job.jobId,
        provider: job.provider,
        status: job.status,
        progress: job.progress,
        error: job.error,
        resultFormat: job.resultFormat,
        ...(job.provider === 'comfyui' ? {
            bridgeId: job.bridgeId,
            bridgeRequest: job.bridgeRequest,
            providerHandle: job.providerHandle,
        } : {}),
        createdAt: job.createdAt,
        updatedAt: job.updatedAt,
    });

    const setProgress = (job, value, max, node) => {
        if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0) return;
        job.progress = { value, max, ...(node ? { node: String(node) } : {}) };
        job.updatedAt = Date.now();
    };

    const clearJobTimer = job => {
        if (job.timeoutTimer) clearTimeout(job.timeoutTimer);
        job.timeoutTimer = undefined;
    };

    const finishBridgeJob = (job, status, error) => {
        if (!['waiting_client', 'generating'].includes(job.status)) return false;
        clearJobTimer(job);
        job.status = status;
        job.error = error;
        job.updatedAt = Date.now();
        job.resolveRun?.();
        return true;
    };

    const pruneTerminalJobs = (protectedJobId) => {
        const cutoff = Date.now() - RETENTION_MS;
        const terminal = [...jobs.values()]
            .filter(job => !ACTIVE_JOB_STATUSES.has(job.status))
            .sort((left, right) => left.updatedAt - right.updatedAt);
        let retainedBytes = terminal.reduce((sum, job) => sum + (job.result?.length || 0), 0);
        for (const job of terminal) {
            if (job.jobId === protectedJobId) continue;
            if (job.updatedAt >= cutoff && retainedBytes <= MAX_RETAINED_RESULT_BYTES) continue;
            retainedBytes -= job.result?.length || 0;
            jobs.delete(job.jobId);
        }
    };

    async function runNovelAI(job, spec) {
        const timeoutSignal = AbortSignal.timeout(NOVELAI_TIMEOUT_MS);
        const response = await fetch('https://image.novelai.net/ai/generate-image', {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                authorization: `Bearer ${spec.apiKey}`,
            },
            body: JSON.stringify(spec.body),
            signal: AbortSignal.any([job.abortController.signal, timeoutSignal]),
        });
        const reader = response.body?.getReader();
        let result = Buffer.alloc(0);
        if (reader) {
            const chunks = [];
            let size = 0;
            try {
                while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    size += value.byteLength;
                    if (size > MAX_RESULT_BYTES) {
                        await reader.cancel().catch(() => {});
                        throw new Error('Image generation result is too large');
                    }
                    chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
                }
            } finally {
                reader.releaseLock();
            }
            result = Buffer.concat(chunks, size);
        }
        if (!response.ok) throw new Error(result.toString('utf8') || `NovelAI returned ${response.status}`);
        job.result = result;
        job.resultFormat = 'novelai-zip';
    }

    function startJob(job, spec) {
        job.status = 'generating';
        job.updatedAt = Date.now();
        job.runPromise = runNovelAI(job, spec)
            .then(() => {
                job.status = 'completed';
                job.updatedAt = Date.now();
                pruneTerminalJobs(job.jobId);
            })
            .catch(error => {
                job.status = job.abortController.signal.aborted ? 'interrupted' : 'failed';
                job.error = error?.message || String(error);
                job.updatedAt = Date.now();
                logger.warn?.('[ImageGenerationJob] Failed:', job.jobId, job.error);
                pruneTerminalJobs(job.jobId);
            });
    }

    function startComfyBridgeJob(job, spec) {
        job.status = 'waiting_client';
        job.bridgeRequest = {
            prompt: spec.prompt,
            negativePrompt: spec.negativePrompt,
            seed: spec.seed,
        };
        job.bridgeId = spec.bridgeId;
        job.updatedAt = Date.now();
        job.runPromise = new Promise(resolve => { job.resolveRun = resolve; });
        const timeoutMs = Math.max(1, Math.min(600, Number(spec.timeoutSeconds) || 120)) * 1000
            + COMFY_RECONNECT_GRACE_MS;
        job.timeoutTimer = setTimeout(() => {
            if (finishBridgeJob(job, 'failed', 'ComfyUI bridge timed out waiting for the browser')) {
                logger.warn?.('[ImageGenerationJob] Bridge timeout:', job.jobId);
            }
        }, timeoutMs);
        job.timeoutTimer.unref();
    }

    function createJob({ jobId, provider, spec }) {
        const existing = jobs.get(jobId);
        if (existing) return existing;
        if (currentProviderLoad() >= capacity.maxActiveProviderJobs) {
            throw createProviderCapacityError(capacity);
        }
        const now = Date.now();
        const job = {
            jobId, provider, status: 'queued', progress: undefined, error: undefined,
            result: undefined, resultFormat: undefined, createdAt: now, updatedAt: now,
            abortController: new AbortController(), runPromise: undefined,
        };
        jobs.set(jobId, job);
        if (provider === 'comfyui') startComfyBridgeJob(job, spec);
        else startJob(job, spec);
        return job;
    }

    async function waitForJob(job) {
        await job.runPromise;
        if (job.status !== 'completed' || !job.result) {
            throw new Error(job.error || `Image generation ended with status ${job.status}`);
        }
        return job;
    }

    function novelAIRequest(settings, prompt, negativePrompt, seed, apiKey, references = {}, options = {}) {
        const config = settings.NAIImgConfig || {};
        const model = String(settings.NAIImgModel || 'nai-diffusion-4-5-full');
        const fixed = getNAIImageFixedSettings(model);
        if (fixed) negativePrompt = '';
        const supportsV4 = model.includes('nai-diffusion-4');
        const positionGrid = model.includes('nai-diffusion-5') ? 'fine' : 'coarse';
        const positive = parseCharacterPrompts(prompt);
        const negative = parseCharacterPrompts(negativePrompt);
        const sourceCharacters = options.characters === undefined ? positive.characters
            : options.characters.map(character => ({
                prompt: character.prompt,
                uc: character.negative ?? '',
                center: { x: character.x, y: character.y },
            }));
        const characters = sourceCharacters
            .map((character, index) => ({
                ...character,
                uc: fixed ? '' : character.uc ?? negative.characters[index]?.prompt ?? '',
                center: character.center ?? characterPositionCenter(character.position, positionGrid),
            }))
            .filter(character => character.prompt);
        const overflow = characters.splice(MAX_NAI_CHARACTERS).map(character => character.prompt);
        prompt = [positive.base, ...overflow].filter(Boolean).join(', ');
        negativePrompt = negative.base;
        const useCoords = options.use_coords ?? (options.characters === undefined
            ? characters.some(character => character.position)
            : characters.some(character => character.center.x !== 0 || character.center.y !== 0));
        const characterCaptions = key => characters.map(character => ({
            char_caption: character[key],
            centers: [character.center],
        }));
        const parameters = {
            params_version: 3,
            add_original_image: true,
            cfg_rescale: fixed?.cfg_rescale ?? config.cfg_rescale,
            controlnet_strength: 1,
            dynamic_thresholding: false,
            n_samples: 1,
            ...orientImageDimensions(config.width, config.height, options.orientation),
            sampler: fixed?.sampler ?? config.sampler,
            steps: fixed?.steps ?? config.steps,
            scale: config.scale,
            negative_prompt: negativePrompt,
            noise_schedule: config.noise_schedule,
            normalize_reference_strength_multiple: true,
            ucPreset: fixed?.ucPreset ?? 3,
            uncond_scale: 1,
            qualityToggle: false,
            legacy_v3_extend: false,
            legacy: false,
            autoSmea: false,
            use_coords: useCoords,
            legacy_uc: config.legacy_uc,
            characterPrompts: characters.map(({ prompt, uc, center }) => ({ prompt, uc, center, enabled: true })),
            v4_prompt: {
                caption: { base_caption: prompt, char_captions: characterCaptions('prompt') },
                use_coords: useCoords,
                use_order: true,
            },
            v4_negative_prompt: {
                caption: { base_caption: negativePrompt, char_captions: characterCaptions('uc') },
                legacy_uc: config.legacy_uc,
            },
            reference_image_multiple: [],
            reference_strength_multiple: [],
            seed,
            prefer_brownian: true,
            deliberate_euler_ancestral_bug: false,
            skip_cfg_above_sigma: null,
            director_reference_images: [],
            director_reference_descriptions: [],
            director_reference_information_extracted: [],
            director_reference_strength_values: [],
            director_reference_secondary_strength_values: [],
        };
        if (config.variety_plus) {
            const pixels = Math.sqrt(Number(config.width) * Number(config.height));
            if (model.includes('nai-diffusion-4-5')) parameters.skip_cfg_above_sigma = pixels * 0.05766;
            else if (supportsV4) parameters.skip_cfg_above_sigma = pixels * 0.01889;
        }
        if (references.mode === 'vibe' && Array.isArray(references.vibeReferences)) {
            for (const vibeReference of references.vibeReferences) {
                const encoding = getNAIVibeEncoding(vibeReference, model);
                if (!encoding?.encoding) continue;
                parameters.reference_image_multiple.push(encoding.encoding);
                parameters.reference_strength_multiple.push(
                    Number.isFinite(vibeReference.strength) ? vibeReference.strength : 0.5,
                );
            }
        }
        const referenceVersion = getNAIPreciseReferenceVersion(model);
        const preciseReferences = Array.isArray(references.preciseReferences)
            ? references.preciseReferences.slice(0, MAX_NAI_REFERENCES)
            : [];
        if (referenceVersion && references.mode === 'reference') {
            const isV5 = referenceVersion === 5;
            for (const preciseReference of preciseReferences) {
                if (!preciseReference?.imageBase64) continue;
                const referenceConfig = preciseReference.config || {};
                const referenceType = getNAIReferenceType(referenceConfig.type, isV5);
                let referenceCaption = referenceType;
                if (isV5) {
                    const sameOutfit = getNAIPreferSameOutfit(referenceType, referenceConfig.preferSameOutfit);
                    if (referenceType === 'outfit') referenceCaption = 'costume';
                    if (referenceType === 'character' && sameOutfit) referenceCaption = 'character_mainoutfit';
                    if (referenceType === 'character&style' && !sameOutfit) referenceCaption = 'character&style_anyoutfit';
                }
                parameters.director_reference_images.push(preciseReference.imageBase64);
                parameters.director_reference_descriptions.push({
                    caption: { base_caption: referenceCaption, char_captions: [] },
                    legacy_uc: isV5 ? false : config.legacy_uc,
                });
                parameters.director_reference_information_extracted.push(1);
                parameters.director_reference_strength_values.push(
                    getNAIReferenceStrength(referenceVersion, referenceConfig.strength),
                );
                // NovelAI sends zero for the secondary strength on V5.
                parameters.director_reference_secondary_strength_values.push(
                    isV5 ? 0 : Math.min(1, Math.max(0, referenceConfig.fidelity ?? 1)),
                );
            }
        }
        return {
            provider: 'novelai',
            spec: {
                apiKey,
                body: {
                    input: prompt,
                    model,
                    action: 'generate',
                    parameters,
                },
            },
        };
    }

    function comfyUIRequest(settings, prompt, negativePrompt, seed, bridgeId) {
        return {
            provider: 'comfyui',
            spec: {
                prompt,
                negativePrompt,
                seed,
                bridgeId,
                timeoutSeconds: settings.comfyConfig?.timeout,
            },
        };
    }

    async function executeImageGeneration(arg) {
        const provider = arg.settings?.sdProvider;
        const request = provider === 'novelai'
            ? novelAIRequest(
                arg.settings, arg.prompt, arg.negativePrompt, arg.seed, arg.apiKey, arg.references, arg,
            )
            : provider === 'comfyui'
                ? comfyUIRequest(arg.settings, arg.prompt, arg.negativePrompt, arg.seed, arg.bridgeId)
                : null;
        if (!request) throw new Error(`Unsupported server image provider: ${provider || 'none'}`);
        const job = createJob({ jobId: arg.jobId, ...request });
        await waitForJob(job);
        let image = job.result;
        if (job.resultFormat === 'novelai-zip') {
            const archive = new ZipReader(new Uint8ArrayReader(job.result), {
                checkCrc32: true,
                useWebWorkers: false,
            });
            try {
                let entry;
                for await (const item of archive.getEntriesGenerator()) {
                    if (!item.directory && /\.(?:png|jpe?g|webp)$/i.test(item.filename)) {
                        entry = item;
                        break;
                    }
                }
                if (!entry) throw new Error('NovelAI response did not contain an image');
                if (!Number.isSafeInteger(entry.uncompressedSize) || entry.uncompressedSize <= 0
                    || entry.uncompressedSize > MAX_RESULT_BYTES) {
                    throw new Error('NovelAI image result is too large');
                }
                const imageData = Buffer.allocUnsafe(entry.uncompressedSize);
                let imageBytes = 0;
                await entry.getData(new WritableStream({
                    write(chunk) {
                        imageBytes += chunk.byteLength;
                        if (imageBytes > imageData.length) throw new Error('NovelAI image result is too large');
                        imageData.set(chunk, imageBytes - chunk.byteLength);
                    },
                }), { useWebWorkers: false });
                if (imageBytes !== imageData.length) throw new Error('NovelAI image result size mismatch');
                image = imageData;
            } finally {
                await archive.close();
            }
        }
        return { job, image };
    }

    function completeBridgeJob(job, result, resultFormat) {
        // Retained results must not keep the upload metadata buffer alive.
        job.result = Buffer.from(result);
        job.resultFormat = ['png', 'jpeg', 'webp'].includes(resultFormat)
            ? resultFormat : 'png';
        job.status = 'completed';
        job.updatedAt = Date.now();
        clearJobTimer(job);
        job.resolveRun?.();
        pruneTerminalJobs(job.jobId);
    }

    const pruneTimer = setInterval(() => {
        pruneTerminalJobs();
    }, 60_000);
    pruneTimer.unref();

    return {
        abortWorkflow: async workflowId => {
            const waits = [];
            for (const job of jobs.values()) {
                if (!job.jobId.startsWith(`${workflowId}:`)
                    || !ACTIVE_JOB_STATUSES.has(job.status)) continue;
                job.abortController.abort();
                if (job.provider === 'comfyui') {
                    finishBridgeJob(job, 'interrupted', 'Image generation workflow was terminated');
                }
                if (job.runPromise) waits.push(job.runPromise);
            }
            await Promise.allSettled(waits);
        },
        abortAll: () => {
            for (const job of jobs.values()) {
                if (ACTIVE_JOB_STATUSES.has(job.status)) {
                    job.abortController.abort();
                    if (job.provider === 'comfyui') {
                        finishBridgeJob(job, 'interrupted', 'Image generation interrupted by server shutdown');
                    }
                }
            }
        },
        createJob,
        setProgress,
        finishBridgeJob,
        completeBridgeJob,
        executeImageGeneration,
        countActiveJobs,
        publicJob,
        releaseResult: jobId => {
            const job = jobs.get(jobId);
            if (job && !ACTIVE_JOB_STATUSES.has(job.status)) {
                job.result = undefined;
            }
        },
        waitForJob,
        jobs,
    };
}

export { createImageGenerationJobService };
