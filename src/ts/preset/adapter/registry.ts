import type { AdapterKind, ModelPreset } from '../types.ts'
import {
    decodeAmazonBedrockResponse,
    decodeAmazonBedrockStream,
    previewAmazonBedrockChatRequest,
    sendAmazonBedrockChatRequest,
    streamAmazonBedrockChatRequest,
} from './amazonBedrock.ts'
import {
    decodeAnthropicResponse,
    decodeAnthropicStream,
    previewAnthropicChatRequest,
    sendAnthropicChatRequest,
    streamAnthropicChatRequest,
} from './anthropicMessages.ts'
import {
    decodeGeminiResponse,
    decodeGeminiStream,
    previewGoogleChatRequest,
    sendGoogleChatRequest,
    streamGoogleChatRequest,
} from './googleGemini.ts'
import {
    decodeChatCompletionResponse,
    decodeChatCompletionStream,
    previewChatRequest,
    sendChatRequest,
    streamChatRequest,
} from './openaiCompatible.ts'
import {
    decodeResponsesResponse,
    decodeResponsesStream,
    previewResponsesRequest,
    sendResponsesRequest,
    streamResponsesRequest,
} from './openaiResponses.ts'
import type {
    AdapterChatOptions,
    AdapterChatResponse,
    AdapterChatStreamDelta,
    AdapterCredential,
    AdapterPreparedRequest,
    AdapterResponseDecoder,
} from './types.ts'

// custom resolves to an HTTP adapter; plugin and echo use separate executors.
export type HttpAdapterKind = Exclude<AdapterKind, 'custom' | 'plugin' | 'echo'>

export interface ModelPresetAdapterSupport {
    readonly streaming: boolean
    readonly tools: boolean
    readonly vision: boolean
    readonly jsonSchema: boolean
    /** leading-only preserves just the leading system block when folding. */
    readonly systemPromptFolding: 'always' | 'custom-only' | 'never' | 'leading-only'
}

export interface ModelPresetAdapterDefinition {
    readonly kind: HttpAdapterKind
    readonly support: ModelPresetAdapterSupport
    readonly send: (
        preset: ModelPreset,
        options: AdapterChatOptions,
        credential?: AdapterCredential,
    ) => Promise<AdapterChatResponse>
    readonly stream: (
        preset: ModelPreset,
        options: AdapterChatOptions,
        credential?: AdapterCredential,
    ) => AsyncGenerator<AdapterChatStreamDelta, void, void>
    readonly preview: (
        preset: ModelPreset,
        options: AdapterChatOptions,
        credential?: AdapterCredential,
    ) => AdapterPreparedRequest | Promise<AdapterPreparedRequest>
    readonly decodeResponse: (
        body: string,
        decoder: AdapterResponseDecoder,
        onRaw?: (raw: unknown) => void,
    ) => AdapterChatResponse
    readonly decodeStream: (
        body: ReadableStream<Uint8Array>,
        decoder: AdapterResponseDecoder,
        onRaw?: (raw: unknown) => void,
    ) => AsyncGenerator<AdapterChatStreamDelta, void, void>
}

export const MODEL_PRESET_ADAPTER_REGISTRY = {
    'openai-compatible': {
        kind: 'openai-compatible',
        support: {
            streaming: true,
            tools: true,
            vision: true,
            jsonSchema: true,
            systemPromptFolding: 'always',
        },
        send: sendChatRequest,
        stream: streamChatRequest,
        preview: previewChatRequest,
        decodeResponse: decodeChatCompletionResponse,
        decodeStream: decodeChatCompletionStream,
    },
    'openai-responses': {
        kind: 'openai-responses',
        support: {
            streaming: true,
            tools: true,
            vision: true,
            jsonSchema: true,
            systemPromptFolding: 'custom-only',
        },
        send: sendResponsesRequest,
        stream: streamResponsesRequest,
        preview: previewResponsesRequest,
        decodeResponse: decodeResponsesResponse,
        decodeStream: decodeResponsesStream,
    },
    'anthropic-messages': {
        kind: 'anthropic-messages',
        support: {
            streaming: true,
            tools: true,
            vision: true,
            jsonSchema: true,
            systemPromptFolding: 'never',
        },
        send: sendAnthropicChatRequest,
        stream: streamAnthropicChatRequest,
        preview: previewAnthropicChatRequest,
        decodeResponse: decodeAnthropicResponse,
        decodeStream: decodeAnthropicStream,
    },
    'google-gemini': {
        kind: 'google-gemini',
        support: {
            streaming: true,
            tools: true,
            vision: true,
            jsonSchema: true,
            systemPromptFolding: 'leading-only',
        },
        send: sendGoogleChatRequest,
        stream: streamGoogleChatRequest,
        preview: previewGoogleChatRequest,
        decodeResponse: (body, _decoder, onRaw) => decodeGeminiResponse(body, onRaw),
        decodeStream: (body, _decoder, onRaw) => decodeGeminiStream(body, onRaw),
    },
    'amazon-bedrock': {
        kind: 'amazon-bedrock',
        support: {
            streaming: true,
            tools: true,
            vision: true,
            jsonSchema: false,
            systemPromptFolding: 'never',
        },
        send: sendAmazonBedrockChatRequest,
        stream: streamAmazonBedrockChatRequest,
        preview: previewAmazonBedrockChatRequest,
        decodeResponse: decodeAmazonBedrockResponse,
        decodeStream: decodeAmazonBedrockStream,
    },
} as const satisfies Record<HttpAdapterKind, ModelPresetAdapterDefinition>

export function getModelPresetAdapterDefinition(
    kind: HttpAdapterKind,
): ModelPresetAdapterDefinition
export function getModelPresetAdapterDefinition(
    kind: AdapterKind,
): ModelPresetAdapterDefinition | undefined
export function getModelPresetAdapterDefinition(
    kind: AdapterKind,
): ModelPresetAdapterDefinition | undefined {
    return kind in MODEL_PRESET_ADAPTER_REGISTRY
        ? MODEL_PRESET_ADAPTER_REGISTRY[kind as HttpAdapterKind]
        : undefined
}
