import { ModelPresetAdapterError } from './error.ts'

export const CLOUDFLARE_ACCOUNT_ID_KEY = 'cloudflareAccountId'
export const CLOUDFLARE_CUSTOM_PATH_ACCOUNT_ID = 'cloudflareAccountId'
export const CLOUDFLARE_GATEWAY_ID_HEADER = 'cf-aig-gateway-id'

// Catalog aliases are not valid API model IDs.
export function normalizeCloudflareAiModelId(modelId: string): string {
    const withoutWorkersAlias = modelId.replace(/^workers-ai\/(?=@cf\/)/u, '')
    return withoutWorkersAlias.replace(
        /^(anthropic\/claude-[a-z][a-z-]*-\d+)-(\d+)(?=$|-)/iu,
        '$1.$2',
    )
}

export function buildCloudflareAiEndpointUrl(
    accountId: string | undefined,
    path = 'chat/completions',
): string {
    const account = sanitizeId(accountId, 'Account ID')
    const endpointPath = path.replace(/^\/+|\/+$/gu, '') || 'chat/completions'
    return `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/ai/v1/${endpointPath}`
}

function sanitizeId(value: string | undefined, label: string): string {
    const trimmed = value?.trim()
    if (!trimmed) {
        throw new ModelPresetAdapterError(
            'invalid-request',
            `Cloudflare ${label} is required`,
            { retryable: false, fallbackEligible: false },
        )
    }
    return trimmed
}
