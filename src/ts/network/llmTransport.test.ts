import { beforeEach, describe, expect, test, vi } from 'vitest'

const { fetchNativeMock } = vi.hoisted(() => ({
  fetchNativeMock: vi.fn(),
}))

vi.mock('./nativeFetch', () => ({
  fetchNative: fetchNativeMock,
}))

import { createLLMTransportFetch } from './llmTransport'
import { EPHEMERAL_SERVER_LLM_EXECUTION, WORKFLOW_LLM_EXECUTION, type LLMRequestInit } from './transportTypes'
import type { RevenantGenerationRequest } from '../process/revenant'

beforeEach(() => {
  fetchNativeMock.mockReset()
  fetchNativeMock.mockResolvedValue(new Response('{}', { status: 200 }))
})

describe('createLLMTransportFetch', () => {
  test('routes workflow provider requests through required durable policy', async () => {
    const request: RevenantGenerationRequest = {
      job: {
        chatId: 'generation-1',
        jobType: 'model',
      },
    }
    const fetchImpl = createLLMTransportFetch({
      chatId: 'generation-1',
      getGenerationRequest: () => request,
      getExecutionPolicy: () => WORKFLOW_LLM_EXECUTION,
    })
    await fetchImpl('https://api.example.com/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: 'Bearer secret' },
      body: '{"messages":[]}',
    })
    expect(fetchNativeMock).toHaveBeenCalledWith(
      'https://api.example.com/v1/chat/completions',
      expect.objectContaining({
        method: 'POST',
        body: '{"messages":[]}',
        chatId: 'generation-1',
        generationRequest: request,
        llmExecutionPolicy: WORKFLOW_LLM_EXECUTION,
        networkRoute: 'auto',
      }),
    )
  })

  test('passes an explicit execution policy to nativeFetch', async () => {
    const directPolicy = { kind: 'ephemeral', durability: 'off', providerRoute: 'direct' } as const
    const fetchImpl = createLLMTransportFetch({
      getGenerationRequest: () => undefined,
      getExecutionPolicy: () => directPolicy,
    })
    await fetchImpl('https://api.example.com/health', {
      method: 'GET',
    })
    expect(fetchNativeMock).toHaveBeenCalledWith(
      'https://api.example.com/health',
      expect.objectContaining({
        llmExecutionPolicy: directPolicy,
      }),
    )
  })

  test('sends follow-up requests without registering a generation', async () => {
    const fetchImpl = createLLMTransportFetch({
      getGenerationRequest: () => ({ job: { chatId: 'generation-1', jobType: 'model' } }),
      getExecutionPolicy: () => WORKFLOW_LLM_EXECUTION,
    })
    const init: LLMRequestInit = { method: 'GET', ephemeral: true }
    await fetchImpl('https://api.example.com/v1/messages/batches/batch-1', init)
    expect(fetchNativeMock).toHaveBeenCalledWith(
      'https://api.example.com/v1/messages/batches/batch-1',
      expect.objectContaining({ generationRequest: undefined, llmExecutionPolicy: EPHEMERAL_SERVER_LLM_EXECUTION }),
    )
  })

  test('applies the centralized local-network route and timeout', async () => {
    const fetchImpl = createLLMTransportFetch({
      getGenerationRequest: () => ({
        job: {
          chatId: 'aux-1',
          jobType: 'otherAx',
        },
      }),
      localNetworkTimeoutMs: 123_000,
    })
    await fetchImpl('http://192.168.0.10:11434/v1/chat/completions', {
      method: 'POST',
      body: '{}',
    })
    expect(fetchNativeMock).toHaveBeenCalledWith(
      'http://192.168.0.10:11434/v1/chat/completions',
      expect.objectContaining({
        networkRoute: 'local_network',
        requestTimeoutMs: 123_000,
      }),
    )
  })

  test('resolves generation context for every adapter dispatch', async () => {
    let chatId = 'first'
    const dispatchedChatIds: string[] = []
    fetchNativeMock.mockImplementation(async (_url, options) => {
      dispatchedChatIds.push(options.generationRequest.job.chatId)
      return new Response('{}', { status: 200 })
    })
    const fetchImpl = createLLMTransportFetch({
      getGenerationRequest: () => ({
        job: {
          chatId,
          jobType: 'model',
        },
      }),
    })
    await fetchImpl('https://api.example.com/v1/chat/completions', { method: 'POST', body: '{}' })
    chatId = 'second'
    await fetchImpl('https://api.example.com/v1/chat/completions', { method: 'POST', body: '{}' })
    expect(dispatchedChatIds).toEqual(['first', 'second'])
  })

  test('runs body interceptors only for chat responses', async () => {
    const fetchImpl = createLLMTransportFetch({ getGenerationRequest: () => undefined })
    const inits: LLMRequestInit[] = [
      { responseDecoder: { adapterKind: 'openai-compatible', stream: true } },
      { responseDecoder: { adapterKind: 'anthropic-messages', stream: false, batch: true } },
      {},
    ]
    for (const init of inits) await fetchImpl('https://api.example.com/v1', { method: 'POST', body: '{}', ...init })
    expect(fetchNativeMock.mock.calls.map(([, options]) => options.interceptor)).toEqual([
      'openai_streaming',
      'anthropic_batching',
      undefined,
    ])
  })
})
