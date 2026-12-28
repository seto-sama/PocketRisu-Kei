import { fetchNative } from '../network/nativeFetch'

// Upstream's Lua request() limits: 5 calls a minute, short HTTPS URLs, no Risu service hosts.
const BANNED_URLS = ['https://realm.risuai.net', 'https://risuai.net', 'https://risuai.xyz']
let windowStart = 0
let requestCount = 0

export async function runLuaRequest(url: string): Promise<string> {
  const reply = (status: number, data: string) => JSON.stringify({ status, data })
  if (windowStart + 60000 < Date.now()) {
    requestCount = 0
    windowStart = Date.now()
  }
  if (requestCount > 5) return reply(429, 'Too many requests. you can request 5 times per minute')
  requestCount++
  if (url.length > 120) return reply(413, 'URL to large. max is 120 characters')
  if (!url.startsWith('https://')) return reply(400, 'Only https requests are allowed')
  if (BANNED_URLS.some(banned => url.startsWith(banned))) return reply(400, 'request to ' + url + ' is not allowed')
  try {
    const response = await fetchNative(url, { method: 'GET' })
    return reply(response.status, await response.text())
  } catch {
    return reply(400, 'internal error')
  }
}
