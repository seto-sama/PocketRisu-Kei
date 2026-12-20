import { ToolError } from './toolError'
import { getEffectiveModelBinding } from '../chatBindingState'
import { buildGeminiCacheKey, getGeminiCacheEntry, resolveGeminiCacheConfig } from '../preset/cache/geminiContextCache'
import { resolveRequestDiagnosticContext } from '../requestDiagnostics'
import type { FetchLogSummary } from '../requestLogStore'
import { loadedRoom } from './room'
import type { Context } from './types'

const pageSize = 4

// Compare only the prompt fields, locally. Neither payloads nor arbitrary request keys leave the device.
function prompt(body: string) {
  try {
    const { system, systemInstruction, instructions, tools, contents, messages, input, cachedContent } =
      JSON.parse(body)
    const parts = contents ?? messages ?? input
    if (!Array.isArray(parts) && typeof parts !== 'string') return
    return [
      tools,
      system ?? systemInstruction ?? instructions,
      cachedContent,
      ...(typeof parts === 'string' ? [parts] : parts),
    ].map(part => JSON.stringify(part) ?? '')
  } catch {
    return
  }
}

function compare(previous: string[], current: string[]) {
  if (!previous || !current) return
  let common = 0
  for (let i = 0; i < Math.max(previous.length, current.length); i++) {
    const a = previous[i] ?? ''
    const b = current[i] ?? ''
    if (a === b) {
      common += a.length
      continue
    }
    let at = 0
    while (at < a.length && a[at] === b[at]) at++
    return { commonChars: common + at, firstDifference: ['tools', 'system', 'cachedContent'][i] ?? i - 3, at }
  }
  return { commonChars: common, identical: true }
}

function tokens(log: FetchLogSummary) {
  const { promptTokens, completionTokens, cachedTokens, cacheReadTokens, cacheCreationTokens } = log
  // Anthropic counts cache reads and writes outside input_tokens. OpenAI and Gemini include hits.
  const input =
    promptTokens === undefined ? undefined : promptTokens + (cacheReadTokens ?? 0) + (cacheCreationTokens ?? 0)
  const read = cacheReadTokens ?? cachedTokens
  const hitPercent = input > 0 && read !== undefined ? Math.round((100 * read) / input) : undefined
  return { input, completionTokens, read, written: cacheCreationTokens, hitPercent }
}

export async function cacheReport({ db, chat }: Context, offset: number) {
  loadedRoom(chat)
  if (!Number.isSafeInteger(offset) || offset < 0) throw new ToolError('Invalid message offset')
  const { getServerFetchLogs, getServerFetchLogById } = await import('../globalApi.svelte')
  const requests: { index: number; requestKey: string }[] = []
  let cursor = offset
  while (cursor < chat.message.length && requests.length < pageSize) {
    const index = chat.message.length - 1 - cursor++
    const message = chat.message[index]
    if (message.role !== 'char' || message.kind) continue
    const { requestKey } = resolveRequestDiagnosticContext(message)
    if (requestKey) requests.push({ index, requestKey })
  }
  const rows = await Promise.all(
    requests.map(async ({ index, requestKey }) => {
      const [log] = (await getServerFetchLogs({ chatId: requestKey, limit: 1 })).content
      if (!log) return { index, log: undefined, parts: undefined }
      const detail = await getServerFetchLogById(log.id)
      return { index, log, parts: prompt(detail.body) }
    }),
  )
  const info = rows.map(({ index, log, parts }, i) => {
    if (!log) return { index, available: false }
    const previous = rows[i + 1]
    return {
      index,
      success: log.success,
      status: log.status,
      durationMs: log.responseDurationMs,
      ...tokens(log),
      sameModel:
        log.model && previous?.log?.model
          ? log.model === previous.log.model && log.provider === previous.log.provider
          : undefined,
      prefix: compare(previous?.parts, parts),
      promptChars: parts?.reduce((n, part) => n + part.length, 0),
    }
  })
  const main = getEffectiveModelBinding(db, chat)?.main
  const preset = db.modelPresets.find(item => item.id === main)
  const config = resolveGeminiCacheConfig(preset?.promptCaching)
  const entry = config && getGeminiCacheEntry(buildGeminiCacheKey(chat.id, 'model', main))
  return {
    section: 'cache',
    offset,
    nextOffset: cursor < chat.message.length ? cursor : null,
    data: JSON.stringify({
      info,
      gemini: config
        ? { ...config, remainingSec: entry ? Math.floor((entry.expiresAt - Date.now()) / 1000) : null }
        : undefined,
      claude1HourCaching: !!preset?.claude1HourCaching,
    }),
  }
}
