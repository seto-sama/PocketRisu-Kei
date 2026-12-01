import { describe, expect, test } from 'vitest'
import { ModelPresetAdapterError } from './error'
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

    test('trims whitespace around inputs', () => {
        const url = buildVertexOpenAIEndpointUrl({ project: '  demo  ', location: '  us-central1  ' })
        expect(url).toBe(
            'https://us-central1-aiplatform.googleapis.com/v1/projects/demo/locations/us-central1/endpoints/openapi/chat/completions',
        )
    })

    test('throws invalid-request when project is empty', () => {
        expectInvalid(() => buildVertexOpenAIEndpointUrl({ project: '', location: 'us-central1' }))
        expectInvalid(() => buildVertexOpenAIEndpointUrl({ project: '   ', location: 'us-central1' }))
    })

    test('throws invalid-request when location is empty', () => {
        expectInvalid(() => buildVertexOpenAIEndpointUrl({ project: 'p', location: '' }))
        expectInvalid(() => buildVertexOpenAIEndpointUrl({ project: 'p', location: '   ' }))
    })

    test('throws invalid-request when project has illegal characters', () => {
        expectInvalid(() => buildVertexOpenAIEndpointUrl({ project: 'demo/proj', location: 'us-central1' }))
        expectInvalid(() => buildVertexOpenAIEndpointUrl({ project: 'demo proj', location: 'us-central1' }))
        expectInvalid(() => buildVertexOpenAIEndpointUrl({ project: 'demo.proj', location: 'us-central1' }))
    })

    test('throws invalid-request when location has illegal characters', () => {
        expectInvalid(() => buildVertexOpenAIEndpointUrl({ project: 'p', location: 'us central1' }))
        expectInvalid(() => buildVertexOpenAIEndpointUrl({ project: 'p', location: 'us_central1' }))
    })
})

function expectInvalid(fn: () => unknown): void {
    try {
        fn()
        throw new Error('expected throw')
    } catch (err) {
        expect(err).toBeInstanceOf(ModelPresetAdapterError)
        if (err instanceof ModelPresetAdapterError) {
            expect(err.kind).toBe('invalid-request')
            expect(err.retryable).toBe(false)
            expect(err.fallbackEligible).toBe(false)
        }
    }
}
