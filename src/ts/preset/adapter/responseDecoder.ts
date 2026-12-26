import { getModelPresetAdapterDefinition } from './registry.ts'
import {
  createThoughtSignatureCollector,
  supportsThoughtSignatures,
  type ThoughtSignatureContext,
} from './thoughtSignatures.ts'
import type { DecodedChatEvent } from './decodedEvents.ts'
import { parseSseStream } from './sse.ts'
import type { AdapterResponseDecoder } from './types.ts'

const DECODER_ADAPTER_KINDS: ReadonlySet<string> = new Set<AdapterResponseDecoder['adapterKind']>([
  'openai-compatible',
  'openai-responses',
  'anthropic-messages',
  'google-gemini',
  'amazon-bedrock',
])

/** Validates a decoder received from an untrusted request. */
export function parseAdapterResponseDecoder(value: unknown): AdapterResponseDecoder | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const input = value as Record<string, unknown>
  if (typeof input.adapterKind !== 'string' || !DECODER_ADAPTER_KINDS.has(input.adapterKind)) return undefined
  if (typeof input.stream !== 'boolean') return undefined
  const decoder: AdapterResponseDecoder = {
    adapterKind: input.adapterKind as AdapterResponseDecoder['adapterKind'],
    stream: input.stream,
  }
  const reasoning = input.reasoning as Record<string, unknown> | undefined
  if (reasoning !== undefined) {
    if (typeof reasoning?.includeNative !== 'boolean' || typeof reasoning.thinkTagFallback !== 'boolean') {
      return undefined
    }
    decoder.reasoning = { includeNative: reasoning.includeNative, thinkTagFallback: reasoning.thinkTagFallback }
  }
  if (input.replayReasoning === true) decoder.replayReasoning = true
  if (input.inferred === true) decoder.inferred = true
  if (input.imageGeneration === true) decoder.imageGeneration = true
  if (input.batchCustomId !== undefined) {
    if (typeof input.batchCustomId !== 'string' || input.batchCustomId.length > 256) return undefined
    decoder.batchCustomId = input.batchCustomId
  }
  return decoder
}

function detectAdapterKind(payload: string): AdapterResponseDecoder['adapterKind'] | undefined {
  let value: Record<string, unknown> | null
  try {
    value = JSON.parse(payload)
  } catch {
    return undefined
  }
  const type = typeof value?.type === 'string' ? value.type : ''
  if (Array.isArray(value?.candidates) || value?.promptFeedback) return 'google-gemini'
  if (Array.isArray(value?.choices)) return 'openai-compatible'
  if (value?.object === 'response' || type.startsWith('response.')) return 'openai-responses'
  if (type === 'message' || type === 'ping' || /^(?:message|content_block)_/.test(type)) return 'anthropic-messages'
  return undefined
}

async function detectResponseFormat(
  decoder: AdapterResponseDecoder,
  body: ReadableStream<Uint8Array>,
): Promise<{ decoder: AdapterResponseDecoder; body: ReadableStream<Uint8Array> }> {
  // Bedrock streams are binary.
  if (!decoder.inferred || decoder.adapterKind === 'amazon-bedrock') return { decoder, body }
  const [probe, source] = body.tee()
  const detected = (payload: string, stream: boolean) => ({
    ...decoder,
    adapterKind: detectAdapterKind(payload) ?? decoder.adapterKind,
    stream,
  })
  let firstEvent = ''
  for await (const { data } of parseSseStream(probe)) {
    firstEvent = data
    if (firstEvent) break
  }
  if (firstEvent) {
    // This promise settles only once `source` ends too.
    void probe.cancel()
    return { decoder: detected(firstEvent, true), body: source }
  }
  const text = await new Response(source).text()
  return {
    decoder: text.trim() ? detected(text, false) : decoder,
    body: new Response(text).body!,
  }
}

// Preserve thought context on decode failure so callers can keep partial results.
export async function decodeAdapterResponseBody(
  requestedDecoder: AdapterResponseDecoder,
  responseBody: ReadableStream<Uint8Array>,
  emit: (event: DecodedChatEvent) => void,
  onThoughtContext?: (context: ThoughtSignatureContext) => void,
): Promise<void> {
  const { decoder, body } = await detectResponseFormat(requestedDecoder, responseBody)
  const definition = getModelPresetAdapterDefinition(decoder.adapterKind)
  const signatures =
    onThoughtContext && supportsThoughtSignatures(decoder.adapterKind)
      ? createThoughtSignatureCollector(decoder.adapterKind, decoder.replayReasoning)
      : undefined
  try {
    if (decoder.stream) {
      for await (const delta of definition.decodeStream(body, decoder, signatures?.add)) {
        emit({ type: 'delta', delta })
      }
    } else {
      const text = await new Response(body).text()
      emit({ type: 'response', response: definition.decodeResponse(text, decoder, signatures?.add) })
    }
  } finally {
    const context = signatures?.finish()
    if (context) onThoughtContext?.(context)
  }
}
