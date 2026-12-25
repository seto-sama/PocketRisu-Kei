import { assistantTools } from '../../shared/assistantTool.mjs'
import { AssistantError, RESOURCE } from './chatgptAuth.js'

// Plan-usage errors that need a user action rather than a silent retry.
const ERROR_STATUS = {
  subscription_sharing_user_not_eligible: 403,
  subscription_sharing_usage_limit_exceeded: 429,
  subscription_sharing_usage_unavailable: 503,
  subscription_sharing_unsupported_capability: 400,
  subscription_sharing_invalid_user: 401,
  subscription_sharing_user_unavailable: 503,
}

async function upstreamError(response) {
  const body = await response.json().catch(() => null)
  const code = body?.error?.code ?? null
  const message = body?.error?.message ?? (typeof body?.detail === 'string' ? body.detail : null)
  return new AssistantError(
    code ?? `upstream_${response.status}`,
    message ?? `ChatGPT returned HTTP ${response.status}`,
    ERROR_STATUS[code] ?? (response.status >= 500 ? 502 : response.status),
  )
}

async function authorizedFetch(auth, fetchImpl, path, init) {
  const send = async (forceRefresh = false) => {
    const { headers, legacy } = await auth.requestAuth(forceRefresh)
    const base = legacy ? 'https://chatgpt.com/backend-api/codex' : RESOURCE
    const url = new URL(`${base}/${path}`)
    if (legacy && path === 'models') url.searchParams.set('client_version', '0.177.4')
    return fetchImpl(url.href, { ...init, headers: { ...init.headers, ...headers } })
  }
  let response = await send()
  if (response.status === 401) {
    await response.body?.cancel()
    response = await send(true)
  }
  return response
}

export async function listModels(auth, { fetchImpl = globalThis.fetch } = {}) {
  const response = await authorizedFetch(auth, fetchImpl, 'models', {
    method: 'GET',
    signal: AbortSignal.timeout(30_000),
  })
  if (!response.ok) throw await upstreamError(response)
  const body = await response.json()
  const models = Array.isArray(body)
    ? body
    : Array.isArray(body.models)
      ? body.models
      : Array.isArray(body.data)
        ? body.data
        : []
  return models
    .filter(model => model && (model.visibility ?? 'list') === 'list')
    .map(model => {
      const id = typeof model === 'string' ? model : model.slug || model.id
      return { id, name: model.display_name || model.name || id }
    })
    .filter(model => typeof model.id === 'string' && model.id.trim())
}

// OpenAI rejects tokens from the ChatGPT sign-in here and offers no other way to read the remaining usage.
export async function getUsage(auth, { fetchImpl = globalThis.fetch } = {}) {
  const { legacy } = await auth.requestAuth()
  if (!legacy) return []
  const response = await authorizedFetch(auth, fetchImpl, '../wham/usage', {
    method: 'GET',
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) throw await upstreamError(response)
  const { rate_limit: limit } = await response.json()
  return [limit?.primary_window, limit?.secondary_window].filter(Boolean).map(window => ({
    remaining: Math.max(0, 100 - window.used_percent),
    minutes: Math.round(window.limit_window_seconds / 60),
    resetsAt: window.reset_at * 1000,
  }))
}

async function* sseEvents(body) {
  const decoder = new TextDecoder()
  let buffer = ''
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true })
    let boundary
    while ((boundary = buffer.search(/\r?\n\r?\n/)) >= 0) {
      const block = buffer.slice(0, boundary)
      buffer = buffer.slice(boundary).replace(/^\r?\n\r?\n/, '')
      const data = block
        .split(/\r?\n/)
        .filter(line => line.startsWith('data:'))
        .map(line => line.slice(5).trimStart())
        .join('\n')
      if (!data || data === '[DONE]') continue
      try {
        yield JSON.parse(data)
      } catch {}
    }
  }
}

export async function* streamResponse(
  auth,
  { model, instructions, input, inspect },
  { fetchImpl = globalThis.fetch, signal } = {},
) {
  const response = await authorizedFetch(auth, fetchImpl, 'responses', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
    body: JSON.stringify({
      model,
      instructions,
      input,
      store: false,
      stream: true,
      tools: inspect ? assistantTools : undefined,
    }),
    signal,
  })
  if (!response.ok || !response.body) throw await upstreamError(response)
  for await (const event of sseEvents(response.body)) {
    switch (event.type) {
      case 'response.output_text.delta':
        if (typeof event.delta === 'string') yield event.delta
        break
      case 'response.output_item.done': {
        const item = event.item
        if (inspect && item?.type === 'function_call' && assistantTools.some(tool => tool.name === item.name)) {
          yield { type: 'call', name: item.name, call_id: item.call_id, arguments: item.arguments }
        }
        break
      }
      case 'response.completed':
        return
      case 'response.failed':
      case 'response.incomplete':
      case 'error': {
        const error = event.response?.error ?? event.error ?? event
        const code = typeof error?.code === 'string' ? error.code : event.type
        throw new AssistantError(code, error?.message ?? 'ChatGPT stopped the response', ERROR_STATUS[code] ?? 502)
      }
    }
  }
  throw new AssistantError('stream_interrupted', 'The response ended before it completed', 502)
}
