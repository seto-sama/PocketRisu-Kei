import type { AdapterResponseDecoder } from '../preset/adapter/types'
import { bodyIntercepterStore } from '../stores.svelte'

// Plugins compare these names, so they must match RisuAI. Bedrock differs because Kei sends Converse bodies.
const requestTypes: Record<AdapterResponseDecoder['adapterKind'], { response: string; stream: string }> = {
  'openai-compatible': { response: 'openai_basic', stream: 'openai_streaming' },
  'openai-responses': { response: 'openai_response_api', stream: 'openai_response_api_streaming' },
  'anthropic-messages': { response: 'anthropic_http', stream: 'anthropic_streaming' },
  'google-gemini': { response: 'gemini_base', stream: 'gemini_base_stream' },
  'amazon-bedrock': { response: 'bedrock_converse', stream: 'bedrock_converse_streaming' },
}

/** RisuAI passes these bodies as objects and every other body as JSON text. */
const objectBodyTypes = new Set(['openai_basic', 'openai_response_api', 'anthropic_http', 'bedrock_converse'])

export function bodyInterceptorType({ adapterKind, stream, batch }: AdapterResponseDecoder): string {
  if (batch) return 'anthropic_batching'
  return requestTypes[adapterKind][stream ? 'stream' : 'response']
}

export async function interceptRequestBody(body: string, type: string): Promise<string> {
  for (const interceptor of bodyIntercepterStore) {
    try {
      const result = await interceptor.callback(objectBodyTypes.has(type) ? JSON.parse(body) : body, type)
      if (typeof result === 'string') body = result || body
      else if (result && typeof result === 'object') body = JSON.stringify(result)
    } catch (error) {
      console.error(error)
    }
  }
  return body
}
