import { expect, it } from 'vitest'
import { getUsageByJobIds, recordGenerationUsage } from './usageDb.js'

it('estimates missing OpenAI usage with the model vocabulary and falls back for unknown models', () => {
    for (const [model, tokens] of [['gpt-4o', 2], ['gpt-4', 5], ['unknown-model', 2]] as const) {
        recordGenerationUsage({
            jobId: model,
            usageProviderId: 'openai',
            usageModelId: model,
            outputText: '안녕하세요',
        })
        expect(getUsageByJobIds([model])[0]?.completionTokens).toBe(tokens)
    }
})
