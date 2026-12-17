import type { AdapterChatStreamDelta } from './types'
import { decodedChatErrorEvent, encodeDecodedChatEvent, type DecodedChatEvent } from './decodedEvents'
import { decodeAdapterResponseBody } from './responseDecoder'
import type { LLMRequestInit } from '../../network/transportTypes'

export async function collectStream(stream: AsyncIterable<AdapterChatStreamDelta>) {
  let text = ''
  let reasoning = ''
  let finishReason: string | undefined
  let usage: AdapterChatStreamDelta['usage']
  for await (const delta of stream) {
    text += delta.textDelta ?? ''
    reasoning += delta.reasoningDelta ?? ''
    if (delta.finishReason) finishReason = delta.finishReason
    if (delta.usage) usage = delta.usage
  }
  return { text, reasoning, finishReason, usage }
}
interface CapturedCall {
  url: string
  method: string
  headers: Record<string, string>
  body: Record<string, unknown>
  signal: AbortSignal | null | undefined
}

export function jsonResponse(body: unknown, init: { status?: number } = {}): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

export function sseResponse(chunks: (string | Error)[]): Response {
  const encoder = new TextEncoder()
  const remaining = chunks.values()
  return new Response(
    new ReadableStream<Uint8Array>({
      pull(controller) {
        const next = remaining.next()
        if (next.done) controller.close()
        else if (typeof next.value === 'string') controller.enqueue(encoder.encode(next.value))
        else controller.error(next.value)
      },
    }),
    { headers: { 'Content-Type': 'text/event-stream' } },
  )
}

export function captureFetch(response: Response | ((call: CapturedCall) => Response)): {
  fetchImpl: typeof fetch
  calls: CapturedCall[]
} {
  const calls: CapturedCall[] = []
  const fetchImpl = decodingFetch(async (input, init) => {
    const call = {
      url: input instanceof Request ? input.url : String(input),
      method: init?.method ?? 'GET',
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body != null ? JSON.parse(init.body as string) : {},
      signal: init?.signal,
    }
    calls.push(call)
    return typeof response === 'function' ? response(call) : response
  })
  return { fetchImpl, calls }
}

export function decodingFetch(fetchImpl: typeof fetch): typeof fetch {
  return async (input, init) => {
    const response = await fetchImpl(input, init)
    const decoder = (init as LLMRequestInit | undefined)?.responseDecoder
    const source = response.body
    if (!decoder || !response.ok || !source) return response
    const encoder = new TextEncoder()
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const emit = (event: DecodedChatEvent) => controller.enqueue(encoder.encode(encodeDecodedChatEvent(event)))
        void decodeAdapterResponseBody(decoder, source, emit)
          .catch(error => emit(decodedChatErrorEvent(error)))
          .finally(() => controller.close())
      },
    })
    return new Response(body, { status: response.status, headers: response.headers })
  }
}
