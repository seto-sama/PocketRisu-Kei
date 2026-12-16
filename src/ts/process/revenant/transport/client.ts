import { BINARY_MESSAGE_CONTENT_TYPE } from './protocol'
import type { RevenantGenerationMetadata, RecoverableGenerationJob } from '../types'
import type { ProviderContextRecord } from '../../../preset/adapter/thoughtSignatures'
import { apiRequestError } from '../../../network/apiError'

interface RevenantGenerationClientDependencies {
    createAuth: () => Promise<string>
    getSyncClientId: () => string
}

let dependencies: RevenantGenerationClientDependencies | undefined

const revenantJobIds = new Map<string, string>()
const locallyObservedRevenantGenerationJobs = new Set<string>()
const revenantMetadata = new Map<string, RevenantGenerationMetadata>()
let revenantRetentionPruned = false

export function configureRevenantGenerationClient(nextDependencies: RevenantGenerationClientDependencies): void {
    dependencies = nextDependencies
}

function requireDependencies(): RevenantGenerationClientDependencies {
    if (!dependencies) {
        throw new Error('Revenant generation client is not configured')
    }
    return dependencies
}

export async function createRevenantGenerationAuth(): Promise<string> {
    const auth = await requireDependencies().createAuth()
    if (!auth) throw new Error('Node auth unavailable')
    return auth
}

export async function queryRevenantProviderContexts(
    responseIds: string[],
    adapterKind: string,
    model: string,
): Promise<ProviderContextRecord[]> {
    if (responseIds.length === 0) return []
    const response = await fetch('/api/generation/provider-contexts/query', {
        method: 'POST',
        ...(await generationJsonRequest({ responseIds: [...new Set(responseIds)], adapterKind, model })),
    })
    if (!response.ok) throw new Error(`Provider context lookup failed (${response.status})`)
    return (await response.json()).records
}

export function getRevenantGenerationSyncClientId(): string {
    return requireDependencies().getSyncClientId()
}

export async function createRevenantGenerationHeaders(): Promise<Record<string, string>> {
    return {
        'risu-auth': await createRevenantGenerationAuth(),
        'x-sync-client-id': getRevenantGenerationSyncClientId(),
    }
}

export async function generationRequest(body: string | Uint8Array<ArrayBuffer>) {
    const headers = await createRevenantGenerationHeaders()
    headers['content-type'] = typeof body === 'string' ? 'application/json' : BINARY_MESSAGE_CONTENT_TYPE
    if (typeof CompressionStream === 'undefined') return { headers, body }

    const source = new Blob([body])
    if (source.size < 16 * 1024) return { headers, body }
    const compressed = await new Response(source.stream().pipeThrough(new CompressionStream('gzip'))).blob()
    if (compressed.size >= source.size) return { headers, body }
    headers['content-encoding'] = 'gzip'
    return { headers, body: compressed }
}

export function generationJsonRequest(value: unknown) {
    // Snapshot live settings before the first await.
    return generationRequest(JSON.stringify(value))
}

export async function reportRevenantGenerationUsage(arg: {
    jobId: string
    timestamp: number
    chatId?: string
    provider?: string
    model?: string
    serviceTier?: string
    usage: unknown
}): Promise<void> {
    const response = await fetch(`/api/logs/usage/${encodeURIComponent(arg.jobId)}`, {
        method: 'POST',
        ...(await generationJsonRequest(arg)),
    })
    if (!response.ok) {
        throw new Error(`Failed to report generation usage: ${response.status}`)
    }
}

export function setRevenantGenerationLocallyObserved(jobId: string, observed: boolean): void {
    if (observed) {
        locallyObservedRevenantGenerationJobs.add(jobId)
    } else {
        locallyObservedRevenantGenerationJobs.delete(jobId)
    }
}

export function isRevenantGenerationLocallyObserved(jobId: string): boolean {
    return locallyObservedRevenantGenerationJobs.has(jobId)
}

export function registerRevenantGenerationMetadata(messageChatId: string, metadata: RevenantGenerationMetadata): void {
    revenantMetadata.set(messageChatId, metadata)
}

export function getRevenantGenerationMetadata(messageChatId: string): RevenantGenerationMetadata | undefined {
    return revenantMetadata.get(messageChatId)
}

export function trackRevenantGenerationJob(messageChatId: string, jobId: string): void {
    revenantJobIds.set(messageChatId, jobId)
}

export async function updateRevenantGenerationMetadata(
    messageChatId: string,
    metadata: RevenantGenerationMetadata,
): Promise<void> {
    revenantMetadata.set(messageChatId, metadata)
    const jobId = revenantJobIds.get(messageChatId)
    if (!jobId) return
    const response = await fetch(`/api/generation/kometes/${encodeURIComponent(jobId)}/metadata`, {
        method: 'PUT',
        ...(await generationJsonRequest({
            generationInfo: metadata.generationInfo,
            promptInfo: metadata.promptInfo,
        })),
    })
    if (!response.ok) {
        throw new Error(`Failed to update generation metadata: ${response.status}`)
    }
}

export async function submitRevenantProviderResult(messageChatId: string, content: string): Promise<void> {
    const jobId = revenantJobIds.get(messageChatId)
    if (!jobId) return
    const response = await fetch(`/api/generation/kometes/${encodeURIComponent(jobId)}/provider-result`, {
        method: 'PUT',
        ...(await generationJsonRequest({ content })),
    })
    if (!response.ok) {
        throw await apiRequestError(response, 'Failed to submit generation result')
    }
}

export async function requestRevenantJobCancel(jobId: string): Promise<void> {
    const response = await fetch(`/api/generation/kometes/${encodeURIComponent(jobId)}/cancel`, {
        method: 'POST',
        headers: await createRevenantGenerationHeaders(),
        keepalive: true,
    })
    if (!response.ok) {
        throw new Error(`Failed to cancel generation job: ${response.status}`)
    }
}

export async function cancelRevenantGeneration(messageChatId: string): Promise<void> {
    const jobId = revenantJobIds.get(messageChatId)
    if (!jobId) return
    await requestRevenantJobCancel(jobId)
    setRevenantGenerationLocallyObserved(jobId, false)
}

export async function consumeRevenantGenerationJob(jobId: string): Promise<void> {
    const response = await fetch(`/api/generation/kometes/${encodeURIComponent(jobId)}/consume`, {
        method: 'POST',
        headers: await createRevenantGenerationHeaders(),
    })
    if (!response.ok) {
        throw new Error(`Failed to consume generation job: ${response.status} ${await response.text()}`)
    }
}

export async function listRecoverableGenerations(): Promise<RecoverableGenerationJob[]> {
    const headers = await createRevenantGenerationHeaders()
    if (!revenantRetentionPruned) {
        const pruned = await fetch('/api/generation/kometes/prune-retained', {
            method: 'POST',
            headers,
        })
        if (pruned.ok) revenantRetentionPruned = true
    }
    const response = await fetch('/api/generation/kometes?recoverable=main&limit=200', {
        headers,
    })
    if (!response.ok) {
        throw new Error(`Failed to list recoverable generations: ${response.status}`)
    }
    const data = await response.json()
    if (!Array.isArray(data?.jobs)) {
        throw new Error('Invalid recoverable generation response')
    }
    return data.jobs as RecoverableGenerationJob[]
}
