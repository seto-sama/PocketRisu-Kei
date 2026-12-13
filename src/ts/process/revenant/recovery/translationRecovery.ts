import { createTranslationProgress } from '../../../translator/translationProgress'
import {
    consumeRecoverableAuxiliaryGeneration,
    listRecoverableAuxiliaryGenerations,
    revenantTranslationTargetsMatch,
    resolveRecoverableAuxiliaryGeneration,
    type TypedRecoverableAuxiliaryJob,
} from '../auxiliary'
import {
    createRevenantOperation,
    isRevenantTranslationOperation,
    type RecoverableAuxiliaryJob,
    type RevenantChatMessageTranslationTarget,
    type RevenantTranslationOperation,
} from '../types'

export interface RevenantTranslationCache {
    get: (key: string) => Promise<string | null>
    store: (key: string, value: string) => Promise<void>
}

export interface RevenantTranslationRequest {
    cacheKey: string
    requestText: string
    styleDecodes: string[]
    operationContext: RevenantTranslationOperation
}

export interface RevenantTranslationRecoveryOptions {
    force?: boolean
    scope?: {
        characterId: string
        roomId: string
    }
    cacheKey?: string
    target?: RevenantChatMessageTranslationTarget | null
    onJobUpdate?: (job: RecoverableAuxiliaryJob) => void
    onSnapshot?: (text: string) => void
}

type RecoverableTranslationJob = TypedRecoverableAuxiliaryJob<RevenantTranslationOperation>

const recoveringTranslationJobs = new Map<string, ReturnType<typeof startTranslationRecovery>>()

export function isUsableTranslationResult(
    value: string | null | undefined,
): value is string {
    return Boolean(value?.trim())
}

export function prepareRevenantTranslationRequest(
    text: string,
    replaceExisting: boolean,
    target: RevenantChatMessageTranslationTarget | null = null,
    cacheKey = text,
): RevenantTranslationRequest {
    const styleDecodes: string[] = []
    const requestText = text.replace(
        /<risu-style>(.+?)<\/risu-style>/gms,
        (_match, style: string) => {
            styleDecodes.push(style)
            return `<style-data style-index="${styleDecodes.length - 1}"></style-data>`
        },
    )
    return {
        cacheKey,
        requestText,
        styleDecodes,
        operationContext: createRevenantOperation({
            kind: 'translation',
            cacheKey,
            styleDecodes,
            replaceExisting,
            target,
        }),
    }
}

export function decodeRevenantTranslation(
    content: string,
    styleDecodes: string[],
): string {
    return content
        .replace(/<style-data style-index="(\d+)" ?\/?>/g, (_match, index) =>
            styleDecodes[Number(index)] ?? '')
        .replace(/<\/style-data>/g, '')
}

export async function completeRevenantTranslation(
    cache: RevenantTranslationCache,
    request: RevenantTranslationRequest,
    content: string,
    jobId?: string | null,
): Promise<string> {
    const result = decodeRevenantTranslation(content, request.styleDecodes)
    // Don't replace a cached translation with empty completed output.
    if (isUsableTranslationResult(result)) {
        await cache.store(request.cacheKey, result)
    }
    if (jobId) {
        try {
            await consumeRecoverableAuxiliaryGeneration(jobId)
        }
        catch (error) {
            console.warn('[Translation] Failed to consume completed translation job:', error)
        }
    }
    return result
}

function isMatchingTranslationJob(
    job: RecoverableAuxiliaryJob,
    options: RevenantTranslationRecoveryOptions,
): job is RecoverableTranslationJob {
    if (
        job.jobType !== 'translate'
        || !isRevenantTranslationOperation(job.operationContext)
    ) return false
    if (
        options.scope
        && (
            job.characterId !== options.scope.characterId
            || job.roomId !== options.scope.roomId
        )
    ) return false
    if (options.target && !revenantTranslationTargetsMatch(job.operationContext.target, options.target)) return false
    return options.cacheKey === undefined
        || job.operationContext.cacheKey === options.cacheKey
}

async function cacheRecoveredTranslation(
    cache: RevenantTranslationCache,
    job: RecoverableAuxiliaryJob,
): Promise<boolean> {
    const content = job.projection?.content
    if (job.status !== 'generated' || !isUsableTranslationResult(content)
        || !isRevenantTranslationOperation(job.operationContext)) return false

    const { cacheKey, styleDecodes, replaceExisting } = job.operationContext
    const existing = await cache.get(cacheKey)
    if (!replaceExisting && existing !== null) return false
    const text = decodeRevenantTranslation(content, styleDecodes)
    if (!isUsableTranslationResult(text) || text === existing) return false
    await cache.store(cacheKey, text)
    return true
}

function startTranslationRecovery(cache: RevenantTranslationCache, job: RecoverableTranslationJob) {
    const updates = createTranslationProgress<RecoverableAuxiliaryJob>()
    const previews = createTranslationProgress<string>()
    const result = resolveRecoverableAuxiliaryGeneration(job, updates.publish, content => {
        const text = decodeRevenantTranslation(content, job.operationContext.styleDecodes)
        if (isUsableTranslationResult(text)) previews.publish(text)
    }).then(async resolved => {
        const recovered = await cacheRecoveredTranslation(cache, resolved)
        await consumeRecoverableAuxiliaryGeneration(resolved.jobId)
        return recovered
    }).finally(() => recoveringTranslationJobs.delete(job.jobId))
    return { updates, previews, result }
}

async function recoverTranslationJob(
    cache: RevenantTranslationCache,
    job: RecoverableTranslationJob,
    options: RevenantTranslationRecoveryOptions,
): Promise<boolean> {
    let recovery = recoveringTranslationJobs.get(job.jobId)
    if (!recovery) {
        recovery = startTranslationRecovery(cache, job)
        recoveringTranslationJobs.set(job.jobId, recovery)
    }
    if (options.onJobUpdate) recovery.updates.subscribe(options.onJobUpdate)
    if (options.onSnapshot) recovery.previews.subscribe(options.onSnapshot)
    return recovery.result
}

export async function recoverRevenantTranslationJobs(
    cache: RevenantTranslationCache,
    options: RevenantTranslationRecoveryOptions = {},
): Promise<number> {
    const jobs = (await listRecoverableAuxiliaryGenerations(options.force))
        .filter(job => isMatchingTranslationJob(job, options))
    const recovered = await Promise.all(
        jobs.map(job => recoverTranslationJob(cache, job, options)),
    )
    return recovered.filter(Boolean).length
}
