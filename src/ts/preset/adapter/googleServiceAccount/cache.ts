import { ModelPresetAdapterError } from '../error.ts'
import { DEFAULT_SCOPE, type ParsedServiceAccount } from './serviceAccount.ts'
import {
    type AccessTokenResult,
    type ExchangeServiceAccountInput,
} from './token.ts'

const REFRESH_SKEW_SECONDS = 60

export interface GetAccessTokenInput {
    serviceAccount: ParsedServiceAccount
    scope?: string
    abortSignal?: AbortSignal
}

export interface ResolvedAccessToken {
    accessToken: string
    tokenType: string
    expiresAtMs: number
}

export interface ServiceAccountTokenCacheOptions {
    now?: () => number
    exchange: (input: ExchangeServiceAccountInput) => Promise<AccessTokenResult>
}

export interface ServiceAccountTokenCache {
    getAccessToken(input: GetAccessTokenInput): Promise<ResolvedAccessToken>
    clear(): void
}

interface CacheEntry {
    token?: ResolvedAccessToken
    inflight?: Promise<ResolvedAccessToken>
}

export function createServiceAccountTokenCache(
    options: ServiceAccountTokenCacheOptions,
): ServiceAccountTokenCache {
    const now = options.now ?? Date.now
    const exchange = options.exchange
    const entries = new Map<string, CacheEntry>()

    function cacheKey(sa: ParsedServiceAccount, scope: string): string {
        return `${sa.tokenUri}|${sa.clientEmail}|${scope}`
    }

    function isFresh(token: ResolvedAccessToken): boolean {
        return token.expiresAtMs - now() > REFRESH_SKEW_SECONDS * 1000
    }

    function fetchAndStore(
        key: string,
        serviceAccount: ParsedServiceAccount,
        scope: string,
    ): Promise<ResolvedAccessToken> {
        const entry = entries.get(key) ?? {}
        // Keep refresh shared; each caller races its own signal against the result.
        const promise = exchange({
            serviceAccount,
            scope,
            now,
        }).then(
            (result) => {
                const resolved: ResolvedAccessToken = {
                    accessToken: result.accessToken,
                    tokenType: result.tokenType,
                    expiresAtMs: result.issuedAtMs + result.expiresInSeconds * 1000,
                }
                entries.set(key, { token: resolved })
                return resolved
            },
            (err) => {
                const current = entries.get(key)
                if (current?.inflight === entry.inflight) {
                    entries.set(key, { token: current.token })
                }
                throw err
            },
        )
        entry.inflight = promise
        entries.set(key, entry)
        // A caller can abort before refresh rejects; this catch prevents an unhandled rejection.
        promise.catch(() => undefined)
        return promise
    }

    async function getAccessToken(input: GetAccessTokenInput): Promise<ResolvedAccessToken> {
        // Reject first so a pre-aborted request never starts and abandons a token exchange.
        if (input.abortSignal?.aborted) {
            throw makeAbortError()
        }
        const scope = input.scope && input.scope.length > 0 ? input.scope : DEFAULT_SCOPE
        const key = cacheKey(input.serviceAccount, scope)
        const existing = entries.get(key)
        const shared: Promise<ResolvedAccessToken> = existing?.inflight
            ?? (existing?.token && isFresh(existing.token)
                ? Promise.resolve(existing.token)
                : fetchAndStore(key, input.serviceAccount, scope))
        return raceWithAbort(shared, input.abortSignal)
    }

    return {
        getAccessToken,
        clear() {
            entries.clear()
        },
    }
}

function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
    if (!signal) return promise
    if (signal.aborted) return Promise.reject(makeAbortError())
    return new Promise<T>((resolve, reject) => {
        const onAbort = (): void => {
            signal.removeEventListener('abort', onAbort)
            reject(makeAbortError())
        }
        signal.addEventListener('abort', onAbort, { once: true })
        promise.then(
            (value) => {
                signal.removeEventListener('abort', onAbort)
                resolve(value)
            },
            (err) => {
                signal.removeEventListener('abort', onAbort)
                reject(err)
            },
        )
    })
}

function makeAbortError(): ModelPresetAdapterError {
    return new ModelPresetAdapterError('aborted', 'Service account token request aborted', {
        retryable: false,
        fallbackEligible: false,
    })
}
