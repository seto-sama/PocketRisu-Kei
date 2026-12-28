import { bodyInterceptorType } from './bodyInterceptors'
import { fetchNative } from './nativeFetch'
import { DEFAULT_REQUEST_TIMEOUT_MS } from '../../../shared/requestTimeout.mjs'
import type { RevenantGenerationRequest } from '../process/revenant'
import { isLocalNetworkUrl } from './localNetwork'
import {
  EPHEMERAL_SERVER_LLM_EXECUTION,
  SINGLE_LLM_EXECUTION,
  type LLMExecutionPolicy,
  type LLMRequestInit,
} from './transportTypes'

export interface LLMTransportFetchOptions {
  /** Resolve at dispatch time so streaming/workflow metadata is not stale. */
  getGenerationRequest: () => RevenantGenerationRequest | undefined
  /** Resolve at dispatch time so a request cannot silently change durability. */
  getExecutionPolicy?: () => LLMExecutionPolicy
  chatId?: string
  localNetworkTimeoutMs?: number
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.toString()
  return input.url
}

function requestHeaders(input: RequestInfo | URL, init?: RequestInit): Record<string, string> {
  const source = init?.headers ?? (input instanceof Request ? input.headers : undefined)
  return Object.fromEntries(new Headers(source).entries())
}

export function createLLMTransportFetch(options: LLMTransportFetchOptions): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = requestUrl(input)
    const method = (init?.method ?? (input instanceof Request ? input.method : 'POST')).toUpperCase() as
      'POST' | 'GET' | 'PUT' | 'DELETE'
    const body = init?.body ?? (input instanceof Request ? await input.clone().arrayBuffer() : undefined)
    const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined)
    const localNetwork = isLocalNetworkUrl(url)
    const { serverProviderAuth, responseDecoder, ephemeral } = (init ?? {}) as LLMRequestInit
    const generationRequest = ephemeral ? undefined : options.getGenerationRequest()
    const executionPolicy = ephemeral
      ? EPHEMERAL_SERVER_LLM_EXECUTION
      : (options.getExecutionPolicy?.() ?? SINGLE_LLM_EXECUTION)
    return fetchNative(url, {
      method,
      headers: requestHeaders(input, init),
      body: body as string | Uint8Array | ArrayBuffer | undefined,
      signal: signal ?? undefined,
      chatId: options.chatId ?? generationRequest?.job.chatId,
      interceptor: responseDecoder && bodyInterceptorType(responseDecoder),
      generationRequest,
      llmExecutionPolicy: executionPolicy,
      serverProviderAuth,
      responseDecoder,
      networkRoute: localNetwork ? 'local_network' : 'auto',
      requestTimeoutMs: localNetwork ? (options.localNetworkTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS) : undefined,
    })
  }) as typeof fetch
}
export type { LLMExecutionPolicy } from './transportTypes'
