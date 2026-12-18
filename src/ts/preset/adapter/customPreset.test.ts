import { describe, expect, test } from 'vitest'
import type { ModelPreset } from '../types'
import { loadSpecialRegistry } from '../registry/loader'
import { resolveSnapshot } from '../registry/snapshot'
import { buildPreparedRequest } from './buildRequest'
import { resolveModelPresetAdapterKind } from './openaiApiMode'
import { previewGoogleChatRequest } from './googleGemini'
import { previewChatRequest } from './openaiCompatible'
import { previewResponsesRequest } from './openaiResponses'
import { previewAnthropicChatRequest } from './anthropicMessages'
import { resolveCustomRuntimePreset } from './customPreset'

function preset(values: Record<string, unknown>): ModelPreset {
  return {
    id: 'custom-preset',
    name: 'Custom',
    profileSnapshot: resolveSnapshot(loadSpecialRegistry(), 'developer:custom'),
    userValues: {
      customFormat: 'openai-chat',
      endpointUrl: 'https://custom.test/v1/chat/completions',
      modelId: 'my-model',
      customAuthKind: 'bearer',
      ...values,
    },
    createdAt: 0,
    updatedAt: 0,
  }
}

describe('Developer Custom preset', () => {
  test.each([
    ['openai-chat', 'openai-compatible'],
    ['openai-responses', 'openai-responses'],
    ['anthropic-messages', 'anthropic-messages'],
    ['google-gemini', 'google-gemini'],
  ] as const)('routes %s through the current %s adapter', (format, expected) => {
    expect(resolveModelPresetAdapterKind(preset({ customFormat: format }))).toBe(expected)
  })

  test('maps OpenAI sampling and applies final freeform parameters', () => {
    const value = preset({
      temperature: 0.7,
      top_p: 0.9,
      top_k: 40,
      max_tokens: 2048,
      reasoning_effort: 'high',
      verbosity: 'low',
      prompt_cache_mode: 'explicit',
      stopSequences: ['</s>', '###'],
    })
    value.additionalParamsText = [
      'temperature=1.1',
      'reasoning=json::{"effort":"high"}',
      'header::X-Custom=yes',
      'header::X-Trace=abc',
    ].join('\n')
    const result = buildPreparedRequest({
      preset: value,
      credential: { apiKey: 'secret' },
    })
    expect(result.url).toBe('https://custom.test/v1/chat/completions')
    expect(result.body).toMatchObject({
      max_tokens: 2048,
      temperature: 1.1,
      top_p: 0.9,
      top_k: 40,
      reasoning_effort: 'high',
      verbosity: 'low',
      prompt_cache_options: { mode: 'explicit' },
      stop: ['</s>', '###'],
      reasoning: { effort: 'high' },
    })
    expect(result.headers).toMatchObject({
      Authorization: 'Bearer secret',
      'X-Custom': 'yes',
      'X-Trace': 'abc',
    })
  })

  test.each(['openai-chat', 'openai-responses'] as const)(
    'treats reasoning effort none as disabled for %s',
    customFormat => {
      const value = preset({ customFormat, reasoning_effort: 'none' })
      const result = buildPreparedRequest({
        preset: value,
        credential: { apiKey: 'secret' },
      })
      const runtime = resolveCustomRuntimePreset(value)
      expect(result.body).not.toHaveProperty('reasoning_effort')
      expect(result.body).not.toHaveProperty('reasoning')
      expect(runtime.profileSnapshot.capabilities).not.toContain('reasoning')
    },
  )

  test.each(['openai-chat', 'openai-responses', 'anthropic-messages'] as const)(
    'ignores a saved Budget effort the profile no longer offers for %s',
    customFormat => {
      const value = preset({
        customFormat,
        reasoning_effort: 'budget',
      })
      const result = buildPreparedRequest({
        preset: value,
        credential: { apiKey: 'secret' },
      })
      expect(result.body).not.toHaveProperty('reasoning_effort')
      expect(result.body).not.toHaveProperty('reasoning')
      expect(result.body).not.toHaveProperty('thinking')
      expect(resolveCustomRuntimePreset(value).profileSnapshot.capabilities).not.toContain('reasoning')
    },
  )

  test('applies the shared Prompt JSON Schema to every Custom wire format', async () => {
    const messages = [{ role: 'user' as const, content: 'Return JSON' }]
    const structuredOutput = {
      strict: true,
      schema: {
        type: 'object',
        properties: { answer: { type: 'string' } },
        required: ['answer'],
        additionalProperties: false,
      },
    }
    const chat = await previewChatRequest(
      preset({ customFormat: 'openai-chat' }),
      { messages, structuredOutput },
      { apiKey: 'key' },
    )
    const responses = await previewResponsesRequest(
      preset({ customFormat: 'openai-responses', endpointUrl: 'https://custom.test/v1/responses' }),
      { messages, structuredOutput },
      { apiKey: 'key' },
    )
    const anthropic = await previewAnthropicChatRequest(
      preset({ customFormat: 'anthropic-messages' }),
      { messages, structuredOutput },
      { apiKey: 'key' },
    )
    const gemini = await previewGoogleChatRequest(
      preset({
        customFormat: 'google-gemini',
        customAuthKind: 'query',
        endpointUrl: 'https://generativelanguage.googleapis.com/v1beta/models/my-model:generateContent',
      }),
      { messages, structuredOutput },
      { apiKey: 'key' },
    )
    expect(chat.body.response_format).toEqual({
      type: 'json_schema',
      json_schema: { name: 'format', ...structuredOutput },
    })
    expect(responses.body.text).toEqual({
      format: { type: 'json_schema', name: 'format', ...structuredOutput },
    })
    expect(anthropic.body.output_config).toEqual({
      format: { type: 'json_schema', schema: structuredOutput.schema },
    })
    expect(gemini.body.generationConfig).toEqual({
      responseMimeType: 'application/json',
      responseJsonSchema: structuredOutput.schema,
    })
  })

  test('geminiIncludeThoughts forces thought summaries for raw Custom thinking configuration', async () => {
    const value = preset({
      customFormat: 'google-gemini',
      customAuthKind: 'query',
      endpointUrl: 'https://generativelanguage.googleapis.com/v1beta/models/my-model:generateContent',
      reasoning_effort: 'none',
      customFlag_geminiIncludeThoughts: true,
    })
    value.additionalParamsText = 'generationConfig.thinkingConfig.thinkingBudget=2048'
    const result = await previewGoogleChatRequest(
      value,
      { messages: [{ role: 'user', content: 'Hello' }] },
      { apiKey: 'google-key' },
    )
    expect(result.body).toMatchObject({
      generationConfig: {
        thinkingConfig: {
          thinkingBudget: 2048,
          includeThoughts: true,
        },
      },
    })
  })

  test.each([
    ['moonshotai/kimi-k3', 'partial'],
    ['deepseek-ai/deepseek-v4', 'prefix'],
  ] as const)('uses hasPrefill to select the %s model-specific prefill extension', async (modelId, extension) => {
    const result = await previewChatRequest(
      preset({ modelId, customFlag_hasPrefill: true }),
      {
        messages: [
          { role: 'user', content: 'Continue this' },
          { role: 'assistant', content: 'Answer: ' },
        ],
      },
      { apiKey: 'key' },
    )
    const messages = result.body.messages as Array<Record<string, unknown>>
    expect(messages[1]).toMatchObject({
      role: 'assistant',
      content: 'Answer: ',
      [extension]: true,
    })
  })
})
