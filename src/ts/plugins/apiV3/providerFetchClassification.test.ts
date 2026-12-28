import { describe, expect, it } from 'vitest'
import { classifyPluginProviderFetch } from './providerFetchClassification'

const dependencyPlaceholder = '__RISU_REVENANT_HYPA_123e4567-e89b__'

describe('classifyPluginProviderFetch', () => {
  it('keeps an OAuth form POST outside generation transport', () => {
    const request = {
      method: 'POST' as const,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=client_credentials&assertion=jwt',
    }
    expect(classifyPluginProviderFetch('https://oauth2.googleapis.com/token', request, dependencyPlaceholder)).toEqual({
      generation: false,
    })
    expect(classifyPluginProviderFetch('https://oauth2.googleapis.com/token', request)).toEqual({
      generation: false,
    })
  })

  it('selects only the dependent Gemini body carrying the workflow placeholder', () => {
    expect(
      classifyPluginProviderFetch(
        'https://aiplatform.googleapis.com/v1/projects/p/locations/global/publishers/google/models/gemini:streamGenerateContent',
        {
          method: 'POST',
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: `memory ${dependencyPlaceholder}` }] }],
          }),
        },
        dependencyPlaceholder,
      ),
    ).toEqual({
      generation: true,
      responseDecoder: { adapterKind: 'google-gemini', stream: true, inferred: true },
    })
    expect(
      classifyPluginProviderFetch(
        'https://aiplatform.googleapis.com/v1/projects/p/locations/global/publishers/google/models/gemini:streamGenerateContent',
        {
          method: 'POST',
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: 'no deferred memory here' }] }],
          }),
        },
        dependencyPlaceholder,
      ),
    ).toEqual({ generation: false })
  })

  it('does not mistake Gemini explicit-cache management for generation', () => {
    expect(
      classifyPluginProviderFetch('https://generativelanguage.googleapis.com/v1beta/cachedContents', {
        method: 'POST',
        body: JSON.stringify({
          model: 'models/gemini-test',
          contents: [{ role: 'user', parts: [{ text: 'cached' }] }],
        }),
      }),
    ).toEqual({ generation: false })
  })
})
