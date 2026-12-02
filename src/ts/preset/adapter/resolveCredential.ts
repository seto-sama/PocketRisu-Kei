import type { ModelPreset } from '../types.ts'
import { buildPreparedRequest } from './buildRequest.ts'
import { ModelPresetAdapterError } from './error.ts'
import {
    type ServiceAccountTokenCache,
} from './googleServiceAccount/cache.ts'
import { parseServiceAccountJson } from './googleServiceAccount/serviceAccount.ts'
import type { AdapterCredential, AdapterPreparedRequest, AdapterRequestContext } from './types.ts'
import { resolvePresetAuth } from './customPreset.ts'

export interface ResolveCredentialInput {
    preset: ModelPreset
    credential?: AdapterCredential
    scope?: string
    abortSignal?: AbortSignal
    tokenCache?: ServiceAccountTokenCache
}

// Browser prep defers service-account exchange so the JSON stays available for server dispatch.
export async function resolveAdapterCredential(
    input: ResolveCredentialInput,
): Promise<AdapterCredential | undefined> {
    const authKind = resolvePresetAuth(input.preset).kind
    if (authKind !== 'google-service-account') {
        return input.credential
    }

    const saJson = input.credential?.apiKey
    if (typeof saJson !== 'string' || saJson.length === 0) {
        throw new ModelPresetAdapterError(
            'auth',
            "Auth kind 'google-service-account' requires the service account JSON in credential.apiKey",
            { retryable: false, fallbackEligible: false },
        )
    }

    const serviceAccount = parseServiceAccountJson(saJson)
    const cache = input.tokenCache
    if (!cache) return { apiKey: '[server-auth]' }
    const token = await cache.getAccessToken({
        serviceAccount,
        scope: input.scope,
        abortSignal: input.abortSignal,
    })

    return {
        apiKey: token.accessToken,
        inlineCredential: {
            kind: 'google-service-account',
            tokenType: token.tokenType,
            expiresAtMs: token.expiresAtMs,
            clientEmail: serviceAccount.clientEmail,
        },
    }
}

export interface PrepareAdapterRequestInput extends AdapterRequestContext {
    scope?: string
    tokenCache?: ServiceAccountTokenCache
}

// Resolve service-account credentials here; direct builds would send raw JSON as bearer auth.
export async function prepareAdapterRequest(
    input: PrepareAdapterRequestInput,
): Promise<AdapterPreparedRequest> {
    // Keep the selected credential's JSON before token resolution so Vertex
    // derives its project from the same account used for authentication.
    const serviceAccountJson =
        resolvePresetAuth(input.preset).kind === 'google-service-account' &&
        typeof input.credential?.apiKey === 'string'
            ? input.credential.apiKey
            : undefined
    const credential = await resolveAdapterCredential({
        preset: input.preset,
        credential: input.credential,
        scope: input.scope,
        abortSignal: input.abortSignal,
        tokenCache: input.tokenCache,
    })
    const prepared = buildPreparedRequest({ ...input, credential, serviceAccountJson })
    if (serviceAccountJson && !input.tokenCache) {
        prepared.serverProviderAuth = { kind: 'google-service-account', serviceAccountJson, scope: input.scope }
    }
    return prepared
}
