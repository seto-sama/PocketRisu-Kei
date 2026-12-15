import { language } from 'src/lang'
import { ApiRequestError, readApiErrorPayload, localizedApiErrorMessage } from '../network/apiError'
import { SaveConflictCancelledError } from './saveConflict.svelte'

export class ConflictError extends Error {
    readonly currentEtag: string
    readonly code?: string

    constructor(message: string, currentEtag: string, code?: string) {
        super(localizedApiErrorMessage({ code, message }))
        this.currentEtag = currentEtag
        this.code = code
        this.name = 'ConflictError'
    }
}

export const CHAT_CONTENT_READ_POLICY = Object.freeze({
    firstResponseTimeoutMs: 30_000,
    idleTimeoutMs: 60_000,
})

// fetch reports no upload progress, so the response deadline grows with the body (about 16 KB/s).
export function saveRequestPolicy(bodyBytes = 0) {
    return { firstResponseTimeoutMs: 120_000 + Math.ceil(bodyBytes / 16), idleTimeoutMs: 60_000 }
}

export class StorageRequestError extends ApiRequestError {
    readonly operation: string

    constructor(
        operation: string,
        status: number,
        serverMessage = '',
        code?: string,
        details?: Record<string, unknown>,
    ) {
        super(status, serverMessage, code, details, '', `${operation} (HTTP ${status})`)
        this.operation = operation
        this.name = 'StorageRequestError'
    }
}

export async function storageRequestError(operation: string, response: Response): Promise<StorageRequestError> {
    const payload = await readApiErrorPayload(response)
    return new StorageRequestError(operation, response.status, payload.message, payload.code, payload.details)
}

export class ChatSaveError extends Error {
    readonly failedChats: [string, string][]
    readonly metadataSaved: boolean
    readonly errors: unknown[]

    constructor(failedChats: [string, string][], metadataSaved: boolean, errors: unknown[]) {
        // When a batch cannot be retried, show the error that requires action.
        const first = errors.find(error => !isRetryableSaveError(error)) ?? errors[0]
        super(
            `Failed to save ${failedChats.length} chat${failedChats.length === 1 ? '' : 's'}: ${first instanceof Error ? first.message : String(first)}`,
            { cause: first },
        )
        this.failedChats = failedChats
        this.metadataSaved = metadataSaved
        this.errors = errors
        this.name = 'ChatSaveError'
    }
}

export function isRetryableSaveError(error: unknown, background = false): boolean {
    if (error instanceof ChatSaveError) return error.errors.every(item => isRetryableSaveError(item, background))
    if (error instanceof ConflictError || error instanceof SaveConflictCancelledError) return false
    if (error instanceof StorageRequestError) {
        return error.status === 408 || error.status === 429 || error.status >= 500
    }
    return !background || error instanceof TypeError || (error instanceof Error && error.name === 'TimeoutError')
}

export function isCancelledSaveConflict(error: unknown): boolean {
    if (error instanceof ChatSaveError) return error.errors.every(isCancelledSaveConflict)
    return error instanceof SaveConflictCancelledError
}

export class SaveConflictError extends Error {
    constructor() {
        super(language.errors.saveConflictRetryExhausted)
        this.name = 'SaveConflictError'
    }
}

const FAST_RETRIES = 4
const BACKGROUND_RETRY_MS = 30_000

export type SaveAttemptResult = 'saved' | 'noop'

export class SaveRetryPolicy {
    private failures = 0

    reset() {
        this.failures = 0
    }

    async runAttempt(save: () => Promise<SaveAttemptResult>) {
        const result = await save()
        if (result === 'saved') this.reset()
        return result
    }

    recordFailure(error: unknown) {
        this.failures += 1
        const background = this.failures > FAST_RETRIES
        const retry = isRetryableSaveError(error, background)
        return {
            retry,
            notify: !retry || this.failures === FAST_RETRIES + 1,
            delayMs: background ? BACKGROUND_RETRY_MS : 500 * this.failures,
        }
    }
}
