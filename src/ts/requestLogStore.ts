import { forageStorage } from './storage/client'
import { TaskConcurrencyLimiter } from './process/memory/taskConcurrencyLimiter'

// Plugins may read only requests started in this session.
export const sessionRequestIds = new Set<string>()

export async function getFetchLogs() {
  const { results } = await new TaskConcurrencyLimiter({ failFast: false }).executeBatch(
    [...sessionRequestIds].reverse().map(id => () => getServerFetchLogById(id)),
  )
  return results.flatMap(result => (result.data ? [result.data] : []))
}

export interface FetchLogSummary {
  id: string
  success: boolean
  date: string
  timestamp: number
  url: string
  responseType?: string
  chatId?: string
  status?: number
  clientId?: string
  platform?: string
  provider?: string
  model?: string
  responseDurationMs?: number | null
  promptTokens?: number
  completionTokens?: number
  cachedTokens?: number
  cacheReadTokens?: number
  cacheCreationTokens?: number
}
export interface FetchLog extends FetchLogSummary {
  body: string
  header: string
  response: string
  payloadAvailable?: boolean
}
export interface FetchLogPage {
  content: FetchLogSummary[]
  total: number
  storage: RequestLogStorage | null
}
export interface RequestLogStorage {
  currentBytes: number
  maxBytes: number
  minBytes: number
}
export type RequestLogClearScope = 'payload' | 'all'

export type FetchLogPageOptions = { limit?: number; beforeId?: string; search?: string; chatId?: string }

async function requestLogs(path = '', init?: RequestInit): Promise<Response> {
  const res = await forageStorage.authFetch(`/api/logs/requests${path}`, init)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res
}

export async function getServerFetchLogs(options: FetchLogPageOptions = {}): Promise<FetchLogPage> {
  const params = new URLSearchParams()
  if (options.limit) params.set('limit', String(options.limit))
  if (options.beforeId) params.set('before_id', options.beforeId)
  if (options.search) params.set('q', options.search)
  if (options.chatId) params.set('chat_id', options.chatId)
  const json = await (await requestLogs(`?${params}`)).json()
  return {
    content: (json.content ?? []) as FetchLogSummary[],
    total: Number(json.total) || 0,
    storage: json.storage,
  }
}

export async function setServerFetchLogLimit(maxBytes: number): Promise<RequestLogStorage> {
  const res = await requestLogs('/limits', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ maxBytes }),
  })
  return res.json()
}

export async function getServerFetchLogById(id: string): Promise<FetchLog> {
  return (await (await requestLogs(`/${encodeURIComponent(id)}`)).json()).content
}

export async function clearServerFetchLogs(scope: RequestLogClearScope) {
  await requestLogs(`?${new URLSearchParams({ scope })}`, { method: 'DELETE' })
  if (scope === 'all') sessionRequestIds.clear()
}

export async function deleteServerFetchLog(id: string) {
  await requestLogs(`/${encodeURIComponent(id)}`, { method: 'DELETE' })
  sessionRequestIds.delete(id)
}
