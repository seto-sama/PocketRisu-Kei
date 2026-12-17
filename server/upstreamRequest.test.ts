import { describe, expect, test, vi } from 'vitest'
import {
  executeUpstreamRequest,
  filterUpstreamResponseHeaders,
  filterUpstreamRequestHeaders,
} from './upstreamRequest.js'

describe('filterUpstreamResponseHeaders', () => {
  test('drops hop-by-hop, stale length, encoding, and browser policy headers', () => {
    const filtered = filterUpstreamResponseHeaders(
      new Headers({
        'Content-Type': 'text/event-stream',
        'Content-Encoding': 'gzip',
        'Content-Length': '123',
        'Transfer-Encoding': 'chunked',
        'Content-Security-Policy': "default-src 'none'",
        'Cache-Control': 'private',
        'X-Upstream': 'kept',
        'Set-Cookie': 'session=upstream; Path=/',
      }),
    )
    expect(filtered).toEqual({
      'content-type': 'text/event-stream',
      'x-upstream': 'kept',
    })
  })
})

test('keeps provider authorization while stripping local credentials and transport headers case-insensitively', () => {
  expect(
    filterUpstreamRequestHeaders({
      Authorization: 'Bearer model-key',
      'X-Api-Key': 'provider-key',
      'Risu-Auth': 'kei-token',
      Cookie: 'session=kei',
      Host: 'kei.local',
      Connection: 'x-hop',
      'X-Hop': 'private',
      'Content-Length': '999',
      'X-Forwarded-For': '127.0.0.1',
    }),
  ).toEqual({ authorization: 'Bearer model-key', 'x-api-key': 'provider-key' })
})

test('the upstream executor surfaces idle body failures and retains response metadata', async () => {
  vi.useFakeTimers()
  try {
    let signal: AbortSignal
    const release = vi.fn()
    const response = await executeUpstreamRequest(
      {
        url: 'https://provider.example',
        method: 'GET',
        idleTimeoutMs: 100,
        outboundPolicy: { prepare: async (url: string) => ({ url, dispatcher: {}, release }) },
      },
      async (_url: string, init: RequestInit) => {
        signal = init.signal!
        return new Response(new ReadableStream(), {
          headers: { 'content-type': 'text/event-stream', 'content-length': '99' },
        })
      },
    )
    expect(response.headers).toEqual({ 'content-type': 'text/event-stream' })
    expect(response.status).toBe(200)
    const failed = expect(new Response(response.body).text()).rejects.toMatchObject({ name: 'TimeoutError' })
    await vi.advanceTimersByTimeAsync(100)
    await failed
    expect(signal!.aborted).toBe(true)
    expect(release).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})

test('follows an HTTPS upgrade and GitHub asset hops without forwarding credentials', async () => {
  const release = vi.fn()
  const prepare = vi.fn(async (url: URL | string) => ({ url: String(url), dispatcher: {}, release }))
  const calls: { url: string; method: string; headers: Record<string, string>; body: unknown }[] = []
  const replies = [
    new Response(null, {
      status: 301,
      headers: { location: 'https://api.github.com/repos/o/r/releases/assets/1' },
    }),
    new Response(null, {
      status: 302,
      headers: { location: 'https://release-assets.githubusercontent.com/a?sig=1' },
    }),
    new Response('asset'),
  ]
  const response = await executeUpstreamRequest(
    {
      url: 'http://api.github.com/repos/o/r/releases/assets/1',
      method: 'POST',
      body: Buffer.from('{}'),
      headers: {
        authorization: 'token secret',
        'content-type': 'application/json',
        accept: 'application/octet-stream',
      },
      outboundPolicy: { prepare },
    },
    async (url: string, init: RequestInit & { headers: Record<string, string> }) => {
      calls.push({ url, method: init.method!, headers: { ...init.headers }, body: init.body })
      return replies.shift()!
    },
  )
  expect(await new Response(response.body).text()).toBe('asset')
  expect(calls.map(({ url, method }) => [url, method])).toEqual([
    ['http://api.github.com/repos/o/r/releases/assets/1', 'POST'],
    ['https://api.github.com/repos/o/r/releases/assets/1', 'GET'],
    ['https://release-assets.githubusercontent.com/a?sig=1', 'GET'],
  ])
  expect(calls[1]).toMatchObject({ body: undefined, headers: { authorization: 'token secret' } })
  expect(calls[1].headers['content-type']).toBeUndefined()
  expect(calls[2].headers).toEqual({ accept: 'application/octet-stream' })
  expect(prepare).toHaveBeenCalledTimes(3)
  expect(release).toHaveBeenCalledTimes(3)
})
