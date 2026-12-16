import { decodedChatErrorEvent, encodeDecodedChatEvent, type DecodedChatEvent } from './decodedEvents'
import { decodeAdapterResponseBody } from './responseDecoder'
import type { LLMRequestInit } from '../../network/transportTypes'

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

export function sseResponse(chunks: string[]): Response {
    const encoder = new TextEncoder()
    const remaining = chunks.values()
    return new Response(
        new ReadableStream<Uint8Array>({
            pull(controller) {
                const next = remaining.next()
                if (next.done) controller.close()
                else controller.enqueue(encoder.encode(next.value))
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
                const emit = (event: DecodedChatEvent) =>
                    controller.enqueue(encoder.encode(encodeDecodedChatEvent(event)))
                void decodeAdapterResponseBody(decoder, source, emit)
                    .catch(error => emit(decodedChatErrorEvent(error)))
                    .finally(() => controller.close())
            },
        })
        return new Response(body, { status: response.status, headers: response.headers })
    }
}
