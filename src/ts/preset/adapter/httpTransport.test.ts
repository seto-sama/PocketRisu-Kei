import { describe, expect, test } from 'vitest'
import { sendPreparedChatRequest } from './httpTransport'
import { encodeDecodedChatEvent, type DecodedChatEvent } from './decodedEvents'
import type { AdapterPreparedRequest, AdapterResponseDecoder } from './types'

const prepared: AdapterPreparedRequest = {
  method: 'POST',
  url: 'https://provider.test/v1/chat',
  headers: {
    'Content-Type': 'application/json',
    Authorization: 'Bearer key',
  },
  body: { model: 'demo', stream: false },
}
const decoder: AdapterResponseDecoder = { adapterKind: 'openai-compatible', stream: false }
const decoded = (event: DecodedChatEvent) => new Response(encodeDecodedChatEvent(event), { status: 200 })

describe('adapter HTTP transport', () => {
  test('sends a prepared request with its decoder and reads the decoded response', async () => {
    const controller = new AbortController()
    let captured: { input: RequestInfo | URL; init?: RequestInit } | undefined
    const fetchImpl: typeof fetch = async (input, init) => {
      captured = { input, init }
      return decoded({ type: 'response', response: { text: 'reply' } })
    }
    await expect(
      sendPreparedChatRequest(prepared, { fetchImpl, abortSignal: controller.signal }, decoder),
    ).resolves.toEqual({ text: 'reply' })
    expect(captured?.input).toBe(prepared.url)
    expect(captured?.init).toMatchObject({
      method: 'POST',
      headers: prepared.headers,
      body: JSON.stringify(prepared.body),
      signal: controller.signal,
      responseDecoder: decoder,
    })
  })

  test('normalizes provider HTTP errors before parsing JSON', async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response(JSON.stringify({ error: { message: 'slow down' } }), {
        status: 429,
        headers: { 'Retry-After': '3' },
      })
    await expect(sendPreparedChatRequest(prepared, { fetchImpl }, decoder)).rejects.toMatchObject({
      kind: 'rate-limit',
      status: 429,
      message: 'slow down',
      retryAfterMs: 3_000,
    })
  })

  test('retries an explicit OpenAI-compatible rate-limit code', async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          error: {
            message: 'Request rejected.',
            code: 'rate_limit_exceeded',
          },
        }),
        { status: 429 },
      )
    await expect(sendPreparedChatRequest(prepared, { fetchImpl }, decoder)).rejects.toMatchObject({
      kind: 'rate-limit',
      status: 429,
      retryable: true,
      fallbackEligible: false,
    })
  })
})
