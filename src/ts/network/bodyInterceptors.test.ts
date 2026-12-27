import { afterEach, expect, it, vi } from 'vitest'

vi.mock('../stores.svelte', () => ({ bodyIntercepterStore: [] }))
import { bodyIntercepterStore } from '../stores.svelte'
import type { AdapterResponseDecoder } from '../preset/adapter/types'
import { bodyInterceptorType, interceptRequestBody } from './bodyInterceptors'

afterEach(() => {
  bodyIntercepterStore.length = 0
  vi.restoreAllMocks()
})

it.each<[AdapterResponseDecoder['adapterKind'], boolean, string, 'object' | 'string']>([
  ['openai-compatible', false, 'openai_basic', 'object'],
  ['openai-compatible', true, 'openai_streaming', 'string'],
  ['openai-responses', false, 'openai_response_api', 'object'],
  ['openai-responses', true, 'openai_response_api_streaming', 'string'],
  ['anthropic-messages', false, 'anthropic_http', 'object'],
  ['anthropic-messages', true, 'anthropic_streaming', 'string'],
  ['google-gemini', false, 'gemini_base', 'string'],
  ['google-gemini', true, 'gemini_base_stream', 'string'],
])('passes %s bodies (stream: %s) as RisuAI does', async (adapterKind, stream, type, form) => {
  const shape = (value: object) => (form === 'string' ? JSON.stringify(value) : value)
  const callback = vi.fn(async () => shape({ model: 'edited' }))
  bodyIntercepterStore.push({ id: 'edit', callback })
  const body = await interceptRequestBody('{"model":"m"}', bodyInterceptorType({ adapterKind, stream }))
  expect(callback).toHaveBeenCalledWith(shape({ model: 'm' }), type)
  expect(body).toBe('{"model":"edited"}')
})

it('keeps the last accepted body when an interceptor fails or returns nothing', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  bodyIntercepterStore.push(
    { id: 'edit', callback: async body => ({ ...(body as object), first: true }) },
    { id: 'throw', callback: () => Promise.reject(new Error('failed')) },
    { id: 'observe', callback: async () => undefined },
  )
  expect(await interceptRequestBody('{}', 'openai_basic')).toBe('{"first":true}')
})
