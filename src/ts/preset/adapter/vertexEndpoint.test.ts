import { describe, expect, test } from 'vitest'
import { buildVertexGeminiEndpointUrl, buildVertexOpenAIEndpointUrl } from './vertexEndpoint'

describe('Vertex endpoint URLs', () => {
  test.each([
    ['us-central1', 'us-central1-aiplatform.googleapis.com'],
    ['us-east5', 'us-east5-aiplatform.googleapis.com'],
    ['us-west1', 'us-west1-aiplatform.googleapis.com'],
    ['europe-west4', 'europe-west4-aiplatform.googleapis.com'],
    ['asia-northeast1', 'asia-northeast1-aiplatform.googleapis.com'],
    ['global', 'aiplatform.googleapis.com'],
    ['us', 'aiplatform.us.rep.googleapis.com'],
    ['eu', 'aiplatform.eu.rep.googleapis.com'],
  ])('returns the expected URLs for location %s', (location, host) => {
    const input = { project: 'demo-proj', location }
    const base = `https://${host}/v1/projects/demo-proj/locations/${location}`
    expect(buildVertexOpenAIEndpointUrl(input)).toBe(`${base}/endpoints/openapi/chat/completions`)
    expect(buildVertexGeminiEndpointUrl(input)).toBe(`${base}/publishers/google/models`)
  })
})
