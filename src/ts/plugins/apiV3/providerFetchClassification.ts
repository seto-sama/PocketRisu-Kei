import type { FetchNativeArgs } from '../../network/nativeFetch'
import type { AdapterResponseDecoder } from '../../preset/adapter/types'
import { isRecord } from '../../util/isRecord'

export interface PluginProviderFetchClassification {
  generation: boolean
  /** Best-effort wire format so the server can project the plugin's response. */
  responseDecoder?: AdapterResponseDecoder
}

function requestBodyText(body: FetchNativeArgs['body']): string | undefined {
  if (typeof body === 'string') return body
  return body && new TextDecoder().decode(body)
}

function requestBodyObject(text: string | undefined): Record<string, unknown> | undefined {
  if (!text) return undefined
  try {
    const parsed: unknown = JSON.parse(text)
    return isRecord(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

function isGenerationEndpoint(pathname: string): boolean {
  return (
    /\/(?:chat\/completions|completions|responses|messages|converse|converse-stream|predictions)\/?$/.test(pathname) ||
    /:(?:generatecontent|streamgeneratecontent)$/.test(pathname) ||
    /\/(?:invoke|invoke-with-response-stream)\/?$/.test(pathname) ||
    /\/(?:api\/)?(?:chat|generate|generate-stream)\/?$/.test(pathname)
  )
}

function isAncillaryEndpoint(pathname: string): boolean {
  return (
    /\/(?:oauth2?|openid-connect)(?:\/|$)/.test(pathname) ||
    /\/(?:token|tokens)(?:\/|$)/.test(pathname) ||
    /\/cachedcontents(?:\/|$)/.test(pathname) ||
    /:(?:counttokens)$/.test(pathname) ||
    /\/(?:count_tokens|embeddings|models|moderations)(?:\/|$)/.test(pathname)
  )
}

function hasGenerationBodyShape(body: Record<string, unknown> | undefined): boolean {
  if (!body) return false
  if (Array.isArray(body['messages']) || Array.isArray(body['contents'])) return true
  if (Array.isArray(body['instances'])) return true
  if ('input' in body && ('model' in body || 'instructions' in body || 'tools' in body)) return true
  return 'prompt' in body && ('model' in body || 'parameters' in body || 'max_tokens' in body)
}

function inferAdapterKind(
  hostname: string,
  pathname: string,
  body: Record<string, unknown> | undefined,
  headers: Record<string, string>,
): AdapterResponseDecoder['adapterKind'] {
  if (
    hostname.includes('bedrock-runtime') ||
    pathname.includes('invoke-with-response-stream') ||
    headers['content-type']?.includes('application/vnd.amazon.eventstream')
  ) {
    return 'amazon-bedrock'
  }
  if (
    pathname.endsWith(':generatecontent') ||
    pathname.endsWith(':streamgeneratecontent') ||
    Array.isArray(body?.['contents'])
  ) {
    return 'google-gemini'
  }
  if (pathname.endsWith('/messages') || headers['anthropic-version'] !== undefined) return 'anthropic-messages'
  if (pathname.endsWith('/responses') || ('input' in (body ?? {}) && !Array.isArray(body?.['messages']))) {
    return 'openai-responses'
  }
  return 'openai-compatible'
}

// Only the request still carrying the deferred prompt placeholder inherits workflow dependencies;
// auth, model-list, cache and usage calls stay normal network requests.
export function classifyPluginProviderFetch(
  url: string,
  options: Pick<FetchNativeArgs, 'method' | 'body' | 'headers'>,
  workflowDependencyPlaceholder?: string,
): PluginProviderFetchClassification {
  if (options.method !== 'POST') return { generation: false }
  const parsedUrl = new URL(url)
  const hostname = parsedUrl.hostname
  const pathname = parsedUrl.pathname.toLowerCase()
  const generationEndpoint = isGenerationEndpoint(pathname)
  if (!workflowDependencyPlaceholder && !generationEndpoint && isAncillaryEndpoint(pathname)) {
    return { generation: false }
  }
  const text = requestBodyText(options.body)
  if (workflowDependencyPlaceholder && !text?.includes(workflowDependencyPlaceholder)) return { generation: false }
  const body = requestBodyObject(text)
  if (!workflowDependencyPlaceholder && !generationEndpoint && !hasGenerationBodyShape(body)) {
    return { generation: false }
  }
  const headers = options.headers ?? {}
  const stream =
    body?.['stream'] === true ||
    pathname.endsWith(':streamgeneratecontent') ||
    pathname.endsWith('/invoke-with-response-stream') ||
    headers['accept']?.includes('text/event-stream') === true ||
    headers['accept']?.includes('application/vnd.amazon.eventstream') === true
  return {
    generation: true,
    responseDecoder: {
      adapterKind: inferAdapterKind(hostname, pathname, body, headers),
      stream,
      inferred: true,
    },
  }
}
