import { describe, expect, test } from 'vitest'
import { buildBedrockConverseEndpointUrl, buildBedrockMantleEndpointUrl } from './bedrockEndpoint'

describe('buildBedrockConverseEndpointUrl', () => {
  test('builds regional Converse and ConverseStream endpoints', () => {
    expect(buildBedrockConverseEndpointUrl('ap-northeast-2', 'global.anthropic.claude:0')).toBe(
      'https://bedrock-runtime.ap-northeast-2.amazonaws.com/model/global.anthropic.claude%3A0/converse',
    )
    expect(buildBedrockConverseEndpointUrl('us-east-1', 'amazon.nova-lite-v1:0', true)).toBe(
      'https://bedrock-runtime.us-east-1.amazonaws.com/model/amazon.nova-lite-v1%3A0/converse-stream',
    )
  })
})

describe('buildBedrockMantleEndpointUrl', () => {
  test('builds a regional Mantle route while preserving its API prefix', () => {
    expect(buildBedrockMantleEndpointUrl('us-west-2', 'openai/v1/responses')).toBe(
      'https://bedrock-mantle.us-west-2.api.aws/openai/v1/responses',
    )
  })
})
