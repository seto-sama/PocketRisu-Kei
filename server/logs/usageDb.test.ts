import { expect, it } from 'vitest'
import { getOutputUsageByChatId, getUsageByJobIds, recordGenerationUsage } from './usageDb.js'

it('estimates missing OpenAI usage with the model vocabulary and falls back for unknown models', () => {
  for (const [model, tokens] of [
    ['gpt-4o', 2],
    ['gpt-4', 5],
    ['unknown-model', 2],
  ] as const) {
    recordGenerationUsage({
      jobId: model,
      usageProviderId: 'openai',
      usageModelId: model,
      outputText: '안녕하세요',
    })
    expect(getUsageByJobIds([model])[0]?.completionTokens).toBe(tokens)
  }
})

it('counts Gemini thinking as reasoning and output, summed over the calls of one response', () => {
  const events = (...usages: object[]) =>
    usages.map(usageMetadata => `data: ${JSON.stringify({ usageMetadata })}\n\n`).join('')
  const record = (jobId: string, rawResponse: string) =>
    recordGenerationUsage({ jobId, chatId: 'gemini-message', usageProviderId: 'google', rawResponse })
  record(
    'gemini-tool-call',
    events(
      { promptTokenCount: 100, thoughtsTokenCount: 50, totalTokenCount: 150 },
      { promptTokenCount: 100, candidatesTokenCount: 10, totalTokenCount: 160 },
    ),
  )
  record('gemini-answer', events({ promptTokenCount: 120, candidatesTokenCount: 30, totalTokenCount: 150 }))

  expect(getUsageByJobIds(['gemini-tool-call'])[0]).toMatchObject({ completionTokens: 60, reasoningTokens: 50 })
  expect(getUsageByJobIds(['gemini-answer'])[0]).toMatchObject({ completionTokens: 30, reasoningTokens: null })
  expect(getOutputUsageByChatId('gemini-message')).toEqual({ completionTokens: 90, reasoningTokens: 50 })
  expect(getOutputUsageByChatId('missing')).toEqual({ completionTokens: null, reasoningTokens: null })
})
