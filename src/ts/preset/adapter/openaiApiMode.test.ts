import { describe, expect, test } from 'vitest'
import type { ModelPreset, ResolvedModelProfileSnapshot } from '../types'
import { previewChatRequest } from './openaiCompatible'
import { previewResponsesRequest } from './openaiResponses'
import {
    applyOpenAiApiModeEndpoint,
    normalizeOpenAiResponsesBodyForMode,
    OPENAI_API_MODE_KEY,
    resolveModelPresetAdapterKind,
} from './openaiApiMode'

function preset(mode: 'completions' | 'responses' | undefined, withSelector = true): ModelPreset {
    const snapshot: ResolvedModelProfileSnapshot = {
        profileId: 'gateway:openai/gpt-5',
        providerBaseId: 'gateway',
        adapterKind: 'openai-compatible',
        auth: { kind: 'bearer', fields: ['apiKey'] },
        endpoint: { kind: 'static', url: 'https://gateway.test/v1/chat/completions' },
        modelId: 'openai/gpt-5',
        schema: withSelector
            ? [
                  {
                      key: OPENAI_API_MODE_KEY,
                      type: 'string',
                      label: 'API Mode',
                      default: 'completions',
                      enum: [
                          { value: 'completions', label: 'Chat Completions' },
                          { value: 'responses', label: 'Responses' },
                      ],
                      mapsTo: { target: 'custom', path: OPENAI_API_MODE_KEY },
                  },
              ]
            : [],
        uiSchema: { groups: [], fields: [] },
        defaults: {},
    }
    return {
        id: 'preset',
        name: 'GPT',
        profileSnapshot: snapshot,
        userValues: mode ? { [OPENAI_API_MODE_KEY]: mode } : {},
        createdAt: 0,
        updatedAt: 0,
    }
}

describe('OpenAI API mode', () => {
    test('defaults generated GPT selectors to Chat Completions', () => {
        expect(resolveModelPresetAdapterKind(preset(undefined))).toBe('openai-compatible')
    })

    test('selects the Responses adapter and endpoint', () => {
        const selected = preset('responses')
        const prepared = {
            method: 'POST' as const,
            url: selected.profileSnapshot.endpoint.url,
            headers: {},
            body: {},
        }

        applyOpenAiApiModeEndpoint(selected, prepared)

        expect(resolveModelPresetAdapterKind(selected)).toBe('openai-responses')
        expect(prepared.url).toBe('https://gateway.test/v1/responses')
    })

    test('translates Chat Completions generation fields for Responses', () => {
        const body: Record<string, unknown> = {
            max_completion_tokens: 4096,
            reasoning_effort: 'high',
            verbosity: 'medium',
        }

        normalizeOpenAiResponsesBodyForMode(preset('responses'), body)

        expect(body).toEqual({
            max_output_tokens: 4096,
            reasoning: { effort: 'high' },
            text: { verbosity: 'medium' },
        })
    })

    test('leaves profiles without the generated selector unchanged', () => {
        const legacy = preset('responses', false)
        const prepared = {
            method: 'POST' as const,
            url: legacy.profileSnapshot.endpoint.url,
            headers: {},
            body: {},
        }

        applyOpenAiApiModeEndpoint(legacy, prepared)

        expect(resolveModelPresetAdapterKind(legacy)).toBe('openai-compatible')
        expect(prepared.url).toBe('https://gateway.test/v1/chat/completions')
    })
})

describe.each([
    { mode: 'completions', preview: previewChatRequest, messagesField: 'messages' },
    { mode: 'responses', preview: previewResponsesRequest, messagesField: 'input' },
] as const)('OpenAI $mode prompt cache', ({ mode, preview, messagesField }) => {
    function cachePreset(modelId = 'gpt-6'): ModelPreset {
        const selected = preset(mode)
        selected.profileSnapshot.modelId = modelId
        selected.profileSnapshot.schema.push({
            key: 'prompt_cache_mode',
            type: 'string',
            label: 'Prompt Cache Mode',
            mapsTo: { target: 'body', path: 'prompt_cache_options.mode' },
        })
        selected.userValues.prompt_cache_mode = 'explicit'
        return selected
    }

    test('adds the generated key, selected mode, and explicit breakpoint', async () => {
        const prepared = await preview(
            cachePreset(),
            {
                messages: [{ role: 'user', content: 'hello', cachePoint: true }],
                promptCacheKey: 'automatic-key',
            },
            { apiKey: 'sk-test' },
        )

        expect(prepared.body.prompt_cache_key).toBe('automatic-key')
        expect(prepared.body.prompt_cache_options).toMatchObject({ mode: 'explicit' })
        const messages = prepared.body[messagesField] as Array<{
            content: Array<Record<string, unknown>>
        }>
        expect(messages[0].content[0]).toMatchObject({
            prompt_cache_breakpoint: { mode: 'explicit' },
        })
    })

    test.each([
        ['prompt_cache_key=manual-key', 'manual-key'],
        ['prompt_cache_key={{none}}', undefined],
    ] as const)('honors additional parameter %s', async (additionalParamsText, expectedKey) => {
        const selected = cachePreset()
        selected.additionalParamsText = additionalParamsText
        const prepared = await preview(
            selected,
            {
                messages: [{ role: 'user', content: 'hello' }],
                promptCacheKey: 'automatic-key',
            },
            { apiKey: 'sk-test' },
        )

        expect(prepared.body.prompt_cache_key).toBe(expectedKey)
    })

    test('omits cache controls for an earlier model', async () => {
        const prepared = await preview(
            cachePreset('gpt-5.5'),
            {
                messages: [{ role: 'user', content: 'hello', cachePoint: true }],
                promptCacheKey: 'automatic-key',
            },
            { apiKey: 'sk-test' },
        )

        expect(prepared.body.prompt_cache_key).toBeUndefined()
        expect(prepared.body.prompt_cache_options).toBeUndefined()
    })
})
