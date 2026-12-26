import {
  createRequestTimeoutSignal,
  fetchWithRequestTimeout,
  requestIdleTimeoutMs,
} from '../../../shared/requestTimeout.mjs'
import { isLocalNetworkUrl } from './localNetwork'
import type { LLMExecutionPolicy } from './transportTypes'
import type { RevenantGenerationRequest } from '../process/revenant'
import { fetchViaGenerationJob } from '../process/revenant/transport'
import { DBState, bodyIntercepterStore } from '../stores.svelte'
import { fetchServerProxy } from './proxy'

export interface FetchNativeArgs {
  serverProviderAuth?: import('./transportTypes').ServerProviderAuth
  responseDecoder?: import('../preset/adapter/types').AdapterResponseDecoder
  body?: string | Uint8Array | ArrayBuffer
  headers?: Record<string, string>
  method?: 'POST' | 'GET' | 'HEAD' | 'PUT' | 'PATCH' | 'DELETE'
  signal?: AbortSignal
  chatId?: string
  generationRequest?: RevenantGenerationRequest
  interceptor?: string
  requestTimeoutMs?: number
  networkRoute?: 'auto' | 'local_network'
  llmExecutionPolicy?: LLMExecutionPolicy
  redirect?: 'error'
}
// Plugins may read only requests started in this session.
export const sessionRequestIds = new Set<string>()

export async function fetchNative(url: string, input: FetchNativeArgs): Promise<Response> {
  const arg = { ...input, method: input.method ?? 'POST' } as FetchNativeArgs & {
    method: NonNullable<FetchNativeArgs['method']>
  }
  if (arg.body === undefined && (arg.method === 'POST' || arg.method === 'PUT')) {
    throw new Error('Body is required for POST and PUT requests')
  }
  let headers = arg.headers ?? {}
  if (!DBState.db.hidePublicStats && new URL(url, globalThis.location?.href).hostname === 'openrouter.ai') {
    const identifiedHeaders = new Headers(headers)
    identifiedHeaders.set('X-Title', 'PocketRisu')
    identifiedHeaders.set('HTTP-Referer', 'https://github.com/PocketRisu/PocketRisu')
    headers = Object.fromEntries(identifiedHeaders.entries())
  }
  let realBody: Uint8Array | undefined
  if (arg.method === 'GET' || arg.method === 'HEAD' || arg.method === 'DELETE') {
    realBody = undefined
  } else if (typeof arg.body === 'string') {
    let body = arg.body
    if (arg.interceptor) {
      for (const interceptor of bodyIntercepterStore) {
        try {
          const transformed = await interceptor.callback(body, arg.interceptor)
          if (typeof transformed === 'string' && transformed) body = transformed
        } catch (error) {
          console.error(error)
        }
      }
    }
    realBody = new TextEncoder().encode(body)
  } else if (arg.body instanceof Uint8Array) {
    realBody = arg.body
  } else if (arg.body instanceof ArrayBuffer) {
    realBody = new Uint8Array(arg.body)
  } else {
    throw new Error('Invalid body type')
  }
  const timeoutSignal = createRequestTimeoutSignal(arg.signal, arg.requestTimeoutMs)
  const requestSignal = timeoutSignal.signal
  const fetchDirect = () =>
    fetchWithRequestTimeout(
      signal =>
        fetch(url, {
          body: realBody as BodyInit,
          headers,
          method: arg.method,
          signal,
          redirect: arg.redirect,
        }),
      {
        signal: requestSignal,
        idleTimeoutMs: requestIdleTimeoutMs(arg.requestTimeoutMs),
      },
    )
  const fetchProxy = () =>
    fetchServerProxy(url, {
      method: arg.method,
      headers,
      body: realBody,
      signal: requestSignal,
      requestTimeoutMs: arg.requestTimeoutMs,
      serverProviderAuth: arg.serverProviderAuth,
    })
  try {
    const revenantRequest = arg.generationRequest
    const useRevenantGenerationJob = !!revenantRequest && !!arg.interceptor && arg.method === 'POST'
    if (revenantRequest && !arg.llmExecutionPolicy) {
      throw new Error('LLM generation requests require an explicit execution policy')
    }
    if (
      arg.llmExecutionPolicy?.kind === 'workflow' &&
      (!revenantRequest?.workflow?.workflowId || !revenantRequest.workflow.stepKey)
    ) {
      throw new Error('Workflow LLM execution requires an active workflow step')
    }
    const durableRequired =
      arg.llmExecutionPolicy?.durability === 'required' ||
      !!revenantRequest?.job.dispatchPolicy ||
      !!revenantRequest?.workflow?.dependency
    if (durableRequired && !useRevenantGenerationJob) {
      throw new Error('Durable LLM transport requires a POST request with generation context and interceptor')
    }
    if (useRevenantGenerationJob && durableRequired) {
      try {
        return await fetchViaGenerationJob(url, {
          method: arg.method,
          headers,
          body: realBody,
          signal: requestSignal,
          requestTimeoutMs: arg.requestTimeoutMs,
          generationRequest: revenantRequest,
          serverProviderAuth: arg.serverProviderAuth,
          responseDecoder: arg.responseDecoder,
          onJobCreated: (jobId, createdAt) => {
            sessionRequestIds.add(jobId)
            revenantRequest.lifecycle?.onJobCreated?.(jobId, createdAt)
          },
          onProviderStarted: revenantRequest.lifecycle?.onProviderStarted,
          onTerminal: revenantRequest.lifecycle?.onTerminal,
        })
      } catch (error) {
        revenantRequest.lifecycle?.onJobRegistrationUnavailable?.(error)
        throw error
      }
    }

    // Service account tokens exist only on the server.
    if (arg.llmExecutionPolicy?.providerRoute === 'server' || arg.serverProviderAuth) {
      return await fetchProxy()
    }
    if (arg.llmExecutionPolicy?.providerRoute === 'direct') return await fetchDirect()
    if (arg.networkRoute === 'local_network' && isLocalNetworkUrl(url)) return await fetchProxy()
    try {
      return await fetchDirect()
    } catch (error) {
      // A timed-out POST may already be running upstream; don't resend it through the proxy.
      if (requestSignal?.aborted || error?.name === 'TimeoutError') throw error
      return await fetchProxy()
    }
  } finally {
    timeoutSignal.cleanup()
  }
}
