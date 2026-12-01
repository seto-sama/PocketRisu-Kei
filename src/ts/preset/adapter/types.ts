import type { ServiceAccountTokenCache } from './googleServiceAccount/cache'
import type { ServerProviderAuth } from '../../network/transportTypes'
import type { GeminiPromptCachingConfig } from '../cache/geminiContextCache'
import type { ModelPreset } from '../types'
import type { ThoughtSignatureContext } from './thoughtSignatures'

export interface AdapterCredential {
    apiKey?: string
    inlineCredential?: unknown
}

export interface AdapterRequestContext {
    preset: ModelPreset
    credential?: AdapterCredential
    abortSignal?: AbortSignal
    stream?: boolean
    /** Precedence: schema/user values < generated defaults < customBody < additional params. */
    generatedBodyDefaults?: Record<string, unknown>
    /** Selected account's raw JSON, used to resolve the Vertex project. */
    serviceAccountJson?: string
}

/** Travels with the request so server-side decoding uses the adapter's options. */
export interface AdapterResponseDecoder {
    adapterKind: 'openai-compatible' | 'openai-responses' | 'anthropic-messages' | 'google-gemini' | 'amazon-bedrock'
    stream: boolean
    /** openai-compatible: native reasoning fields and `<think>` tag fallback. */
    reasoning?: { includeNative: boolean, thinkTagFallback: boolean }
    /** openai-compatible: an Images API response instead of a chat completion. */
    imageGeneration?: boolean
    /** anthropic-messages: select this request from a Message Batches JSONL result. */
    batchCustomId?: string
}

export interface AdapterPreparedRequest {
    serverProviderAuth?: ServerProviderAuth
    method: 'POST'
    url: string
    headers: Record<string, string>
    body: Record<string, unknown>
}

export type AdapterErrorKind =
    | 'network'
    | 'timeout'
    | 'aborted'
    | 'auth'
    | 'rate-limit'
    | 'invalid-request'
    | 'not-found'
    | 'server'
    | 'parse'
    | 'unsupported'
    | 'unknown'

export interface AdapterError {
    kind: AdapterErrorKind
    message: string
    status?: number
    retryAfterMs?: number
    retryable: boolean
    fallbackEligible: boolean
    cause?: unknown
}

export interface AdapterStreamEvent {
    event?: string
    data: string
    id?: string
}

export type AdapterChatRole = 'system' | 'developer' | 'user' | 'assistant' | 'tool'

export interface AdapterToolCall {
    id: string
    name: string
    /** Arguments as the provider's original JSON string. */
    arguments: string
    /** Gemini signature to echo on tool follow-ups. */
    signature?: string
}

export interface AdapterReasoningPart {
    text?: string
    signature?: string
    redactedData?: string
}

export interface AdapterImagePart {
    kind: 'image'
    base64: string
    mime?: string
}

export interface AdapterMediaPart {
    kind: 'audio' | 'video'
    base64: string
    mime?: string
}

export interface AdapterGeneratedMedia {
    kind: 'image' | 'audio'
    base64: string
    mime: string
}

export interface AdapterChatMessage {
    role: AdapterChatRole
    content: string
    name?: string
    toolCallId?: string
    toolCalls?: AdapterToolCall[]
    reasoning?: AdapterReasoningPart[]
    responseId?: string
    thoughtContext?: ThoughtSignatureContext
    /** Raw provider payload for exact replay during the active tool loop. */
    providerEcho?: unknown
    images?: AdapterImagePart[]
    media?: AdapterMediaPart[]
    /** Gemini uses the last marked message as its explicit cache boundary. */
    cachePoint?: boolean
}

export interface AdapterToolDef {
    name: string
    description?: string
    /** JSON Schema already simplified by the caller for the target provider. */
    parameters: unknown
}

export interface AdapterUsage {
    promptTokens?: number
    completionTokens?: number
    totalTokens?: number
    cachedTokens?: number
}

export interface AdapterChatResponse {
    text: string
    media?: AdapterGeneratedMedia[]
    toolCalls?: AdapterToolCall[]
    reasoning?: AdapterReasoningPart[]
    providerEcho?: unknown
    finishReason?: string
    usage?: AdapterUsage
    /** Job ID used to attach delayed batch usage to the original usage row. */
    deferredUsageJobId?: string
    /** Raw batch usage reported against deferredUsageJobId. */
    providerUsage?: unknown
}

export interface AdapterChatStreamDelta {
    textDelta: string
    reasoningDelta?: string
    finishReason?: string
    usage?: AdapterUsage
}

export interface AdapterCacheContext {
    promptCaching: GeminiPromptCachingConfig
    chatKey: string
    task: string
    presetId: string
    generationId?: string
}

export interface AdapterChatOptions {
    /** Supplied by the execution host for service-account token exchange. */
    tokenCache?: ServiceAccountTokenCache
    messages: AdapterChatMessage[]
    /** Used unless preset parameters explicitly set or remove prompt_cache_key. */
    promptCacheKey?: string
    tools?: AdapterToolDef[]
    structuredOutput?: {
        schema: Record<string, unknown>
        strict: boolean
    }
    abortSignal?: AbortSignal
    fetchImpl?: typeof fetch
    generationId?: string
    cache?: AdapterCacheContext
}
