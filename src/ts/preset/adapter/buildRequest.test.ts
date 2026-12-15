import { describe, expect, test } from 'vitest'
import type { RegistryFieldSchema, ResolvedModelProfileSnapshot } from '../types'
import { createTestModelPreset as makePreset, createTestProfileSnapshot as makeSnapshot } from './__testFixtures'
import { buildPreparedRequest } from './buildRequest'
import { ModelPresetAdapterError } from './error'
import { makeServiceAccountJson } from './googleServiceAccount/__testFixtures'

const credential = { apiKey: 'sk' }
const endpointField: RegistryFieldSchema = {
    key: 'endpointUrl',
    type: 'string',
    label: 'Endpoint URL',
    mapsTo: { target: 'custom', path: 'endpointUrl' },
}
const tierField: RegistryFieldSchema = {
    key: 'service_tier',
    type: 'string',
    label: 'Service Tier',
    mapsTo: { target: 'header', path: 'X-Vertex-AI-LLM-Shared-Request-Type' },
}

function prepare(snapshot: Partial<ResolvedModelProfileSnapshot>, userValues: Record<string, unknown> = {}) {
    const preset = makePreset({ profileSnapshot: makeSnapshot(snapshot), userValues })
    return buildPreparedRequest({ preset, credential })
}

function expectInvalidRequest(request: () => unknown, message?: string) {
    try {
        request()
    } catch (error) {
        expect(error).toBeInstanceOf(ModelPresetAdapterError)
        expect(error).toMatchObject({ kind: 'invalid-request', retryable: false })
        if (message) expect(error).toHaveProperty('message', expect.stringContaining(message))
        return
    }
    expect.fail('Expected an invalid request')
}

describe('buildPreparedRequest', () => {
    test('merges defaults, templates and mapped values with bearer auth', () => {
        const result = prepare(
            {
                defaults: { stream: false, temperature: 0.5 },
                bodyTemplate: { max_tokens: 1024 },
            },
            { modelId: 'demo-faster', temperature: 0.9 },
        )
        expect(result.method).toBe('POST')
        expect(result.url).toBe('https://demo.test/v1/chat/completions')
        expect(result.body).toEqual({
            stream: false,
            temperature: 0.5,
            max_tokens: 1024,
            model: 'demo-faster',
        })
        expect(result.headers).toEqual({
            'Content-Type': 'application/json',
            Authorization: 'Bearer sk',
        })
    })

    test.each([
        { input: {}, body: { reasoning_effort: 'low' } },
        { input: { reasoning: '' }, body: {} },
        { input: { reasoning: null }, body: { reasoning_effort: null } },
    ])('uses schema defaults only for absent values ($input)', ({ input, body }) => {
        const result = prepare(
            {
                schema: [
                    {
                        key: 'reasoning',
                        type: 'string',
                        label: 'Reasoning',
                        default: 'low',
                        mapsTo: { target: 'body', path: 'reasoning_effort' },
                    },
                ],
            },
            input,
        )
        expect(result.body).toStrictEqual(body)
    })

    test('keeps auth, custom and unmapped fields out of the body', () => {
        const result = prepare(
            {
                schema: [
                    { key: 'apiKey', type: 'string', label: 'API Key', mapsTo: { target: 'auth', path: 'apiKey' } },
                    { key: 'helpOnly', type: 'string', label: 'Help' },
                    { key: 'extra', type: 'string', label: 'Extra', mapsTo: { target: 'custom', path: 'extra' } },
                ],
            },
            { apiKey: 'ignored', helpOnly: 'visible', extra: 'ignored' },
        )
        expect(result.body).toEqual({})
    })

    test('routes header and query mapsTo targets', () => {
        const result = prepare(
            {
                schema: [
                    {
                        key: 'projectId',
                        type: 'string',
                        label: 'Project',
                        mapsTo: { target: 'header', path: 'X-Project-Id' },
                    },
                    {
                        key: 'apiVersion',
                        type: 'string',
                        label: 'API Version',
                        mapsTo: { target: 'query', path: 'api-version' },
                    },
                ],
            },
            { projectId: 'proj-123', apiVersion: '2025-05-01' },
        )
        expect(result.headers['X-Project-Id']).toBe('proj-123')
        expect(result.url).toBe('https://demo.test/v1/chat/completions?api-version=2025-05-01')
    })

    test.each([
        ['priority', 'priority'],
        ['', 'flex'],
    ])('overrides the template header only for a nonempty tier (%j)', (tier, expected) => {
        const header = 'X-Vertex-AI-LLM-Shared-Request-Type'
        const result = prepare(
            {
                schema: [tierField],
                headerTemplate: { [header]: 'flex' },
            },
            { service_tier: tier },
        )
        expect(result.headers[header]).toBe(expected)
    })

    test('rejects a retired Budget effort from a snapshot that still offers it', () => {
        expectInvalidRequest(
            () =>
                prepare(
                    {
                        schema: [
                            {
                                key: 'effort',
                                semantic: 'reasoningEffort',
                                type: 'string',
                                label: 'Reasoning Effort',
                                enum: [
                                    { value: 'high', label: 'High' },
                                    { value: 'budget', label: 'Budget' },
                                ],
                                mapsTo: { target: 'body', path: 'output_config.effort' },
                            },
                        ],
                        uiSchema: { groups: [], fields: [{ key: 'effort', widget: 'select', visibility: 'basic' }] },
                    },
                    { effort: 'budget' },
                ),
            'Additional Parameters',
        )
    })

    test('customBody and customHeaders override prior merges', () => {
        const preset = makePreset({
            profileSnapshot: makeSnapshot({ defaults: { stream: false } }),
            userValues: { modelId: 'demo-fast' },
            customBody: { stream: true, model: 'demo-overridden', extra: 1 },
            customHeaders: { 'X-Custom': '1', 'Content-Type': 'application/x-custom' },
        })
        const result = buildPreparedRequest({ preset, credential })
        expect(result.body).toEqual({ stream: true, model: 'demo-overridden', extra: 1 })
        expect(result.headers).toEqual({
            'Content-Type': 'application/x-custom',
            'X-Custom': '1',
            Authorization: 'Bearer sk',
        })
    })

    test('applies generated defaults before custom body and additional parameters', () => {
        const generatedBodyDefaults = { prompt_cache_key: 'automatic-key' }
        const preset = makePreset()
        const request = () => buildPreparedRequest({ preset, credential, generatedBodyDefaults })

        expect(request().body.prompt_cache_key).toBe('automatic-key')
        preset.customBody = { prompt_cache_key: 'custom-key' }
        expect(request().body.prompt_cache_key).toBe('custom-key')
        preset.additionalParamsText = 'prompt_cache_key={{none}}'
        expect(request().body).not.toHaveProperty('prompt_cache_key')
    })

    const budgetField: RegistryFieldSchema = {
        key: 'thinkingBudget',
        type: 'integer',
        label: 'Thinking Budget',
        mapsTo: { target: 'body', path: 'thinking.budget_tokens' },
    }

    test('creates missing objects along a nested body path', () => {
        const result = prepare({ schema: [budgetField] }, { thinkingBudget: 1024 })
        expect(result.body).toEqual({ thinking: { budget_tokens: 1024 } })
    })

    test('does not mutate nested objects inside snapshot defaults/bodyTemplate or customBody', () => {
        const defaults = { thinking: { type: 'enabled' as const } }
        const bodyTemplate = { tools: [{ name: 'search' }] }
        const customBody = { extras: { nested: { value: 1 } } }
        const preset = makePreset({
            profileSnapshot: makeSnapshot({ defaults, bodyTemplate, schema: [budgetField] }),
            userValues: { thinkingBudget: 1024 },
            customBody,
        })
        const result = buildPreparedRequest({ preset, credential })
        expect(result.body).toEqual({
            thinking: { type: 'enabled', budget_tokens: 1024 },
            tools: [{ name: 'search' }],
            extras: { nested: { value: 1 } },
        })
        expect(defaults).toEqual({ thinking: { type: 'enabled' } })
        expect(bodyTemplate).toEqual({ tools: [{ name: 'search' }] })
        expect(customBody).toEqual({ extras: { nested: { value: 1 } } })
        expect(result.body.thinking).not.toBe(defaults.thinking)
        expect(result.body.tools).not.toBe(bodyTemplate.tools)
        expect((result.body.extras as Record<string, unknown>).nested).not.toBe(customBody.extras.nested)
    })

    test('uses the backfilled model field default when the user omitted it', () => {
        expect(prepare({ modelId: 'gpt-5' }).body).toEqual({ model: 'gpt-5' })
    })

    test.each(['', 'https://demo.test/v1'])('uses the mapped override for static URL %j', url => {
        const endpointUrl = 'https://my-proxy.example/v1/chat/completions'
        const result = prepare(
            {
                endpoint: { kind: 'static', url },
                schema: [...makeSnapshot().schema, endpointField],
            },
            { endpointUrl, modelId: 'demo-fast' },
        )
        expect(result.url).toBe(endpointUrl)
        expect(result.body).toEqual({ model: 'demo-fast' })
    })

    test('rejects a static endpoint without a URL', () => {
        expectInvalidRequest(() => prepare({ endpoint: { kind: 'static', url: '' } }))
    })

    test('rejects an empty override even with a valid static URL', () => {
        expectInvalidRequest(() => prepare({ schema: [endpointField] }, { endpointUrl: '' }))
    })
})

describe('buildPreparedRequest — Vertex project/location resolution', () => {
    const serviceAccountJson = makeServiceAccountJson({ project_id: 'sa-project' })
    const vertexCredential = { apiKey: 'ya29.token' }

    type VertexKind = 'vertex-openai' | 'vertex-gemini'

    function vertexPreset(kind: VertexKind, userValues: Record<string, unknown> = {}, location = 'global') {
        return makePreset({
            profileSnapshot: makeSnapshot({
                auth: { kind: 'google-service-account', fields: ['serviceAccountJson'] },
                endpoint: { kind },
                schema: [
                    {
                        key: 'serviceAccountJson',
                        type: 'string',
                        label: 'Service Account JSON',
                        secret: true,
                        mapsTo: { target: 'auth', path: 'apiKey' },
                    },
                    {
                        key: 'location',
                        type: 'string',
                        label: 'Location',
                        default: location,
                        mapsTo: { target: 'custom', path: 'location' },
                    },
                    endpointField,
                    tierField,
                ],
            }),
            userValues,
        })
    }

    test('sends both Vertex routing headers for a selected Flex tier', () => {
        const preset = vertexPreset('vertex-gemini', { service_tier: 'flex' })
        const result = buildPreparedRequest({ preset, credential: vertexCredential, serviceAccountJson })
        expect(result.headers).toMatchObject({
            'X-Vertex-AI-LLM-Request-Type': 'shared',
            'X-Vertex-AI-LLM-Shared-Request-Type': 'flex',
        })
    })

    const globalGemini =
        'https://aiplatform.googleapis.com/v1/projects/sa-project/locations/global/publishers/google/models'
    const customUrl = 'https://custom.example/v1/projects/over/locations/global/publishers/google/models'
    test.each<{
        kind: VertexKind
        values: Record<string, unknown>
        location?: string
        url: string
    }>([
        {
            kind: 'vertex-openai',
            values: {},
            location: 'us-central1',
            url: 'https://us-central1-aiplatform.googleapis.com/v1/projects/sa-project/locations/us-central1/endpoints/openapi/chat/completions',
        },
        {
            kind: 'vertex-openai',
            values: { endpointUrl: '' },
            url: 'https://aiplatform.googleapis.com/v1/projects/sa-project/locations/global/endpoints/openapi/chat/completions',
        },
        { kind: 'vertex-openai', values: { location: 'us-east5', endpointUrl: customUrl }, url: customUrl },
        { kind: 'vertex-gemini', values: {}, url: globalGemini },
        { kind: 'vertex-gemini', values: { location: '' }, url: globalGemini },
        { kind: 'vertex-gemini', values: { serviceAccountJson: '{broken' }, url: globalGemini },
        {
            kind: 'vertex-gemini',
            values: { location: 'us-east5' },
            url: 'https://us-east5-aiplatform.googleapis.com/v1/projects/sa-project/locations/us-east5/publishers/google/models',
        },
    ])('resolves $kind using selected credentials and $values', ({ kind, values, url, location }) => {
        const preset = vertexPreset(kind, values, location)
        const result = buildPreparedRequest({ preset, credential: vertexCredential, serviceAccountJson })
        expect(result.url).toBe(url)
        expect(result.headers.Authorization).toBe('Bearer ya29.token')
    })

    test.each([
        ['missing', undefined],
        ['malformed', '{broken'],
        ['without project_id', makeServiceAccountJson({ project_id: undefined })],
    ])('rejects %s selected JSON even when userValues has a valid credential', (_case, selectedJson) => {
        const preset = vertexPreset('vertex-gemini', { serviceAccountJson })
        expectInvalidRequest(() =>
            buildPreparedRequest({
                preset,
                credential: vertexCredential,
                serviceAccountJson: selectedJson,
            }),
        )
    })
})

describe('buildPreparedRequest — Cloudflare AI endpoint resolution', () => {
    function cloudflarePreset(cloudflareAccountId: string, withGateway = false) {
        return makePreset({
            profileSnapshot: makeSnapshot({
                auth: { kind: 'bearer', fields: ['cloudflareApiToken'] },
                endpoint: { kind: 'cloudflare-ai' },
                headerTemplate: withGateway ? { 'cf-aig-gateway-id': 'default' } : {},
                schema: [
                    {
                        key: 'cloudflareApiToken',
                        type: 'string',
                        label: 'API Token',
                        secret: true,
                        mapsTo: { target: 'auth', path: 'apiKey' },
                    },
                    {
                        key: 'cloudflareAccountId',
                        type: 'string',
                        label: 'Account ID',
                        required: true,
                        secret: true,
                        mapsTo: { target: 'custom', path: 'cloudflareAccountId' },
                    },
                ],
            }),
            userValues: { cloudflareAccountId },
        })
    }

    test('builds a Workers AI request from the masked Account ID field', () => {
        const preset = cloudflarePreset(' account-123 ')
        const result = buildPreparedRequest({ preset, credential })
        expect(result.url).toBe('https://api.cloudflare.com/client/v4/accounts/account-123/ai/v1/chat/completions')
        expect(result.headers.Authorization).toBe('Bearer sk')
        expect(result.headers['cf-aig-gateway-id']).toBeUndefined()
    })

    test('allows additional parameters to override the default AI Gateway header', () => {
        const preset = cloudflarePreset('account-123', true)
        const gateway = () => buildPreparedRequest({ preset, credential }).headers['cf-aig-gateway-id']
        expect(gateway()).toBe('default')
        preset.additionalParamsText = 'header::cf-aig-gateway-id=my-gateway'
        expect(gateway()).toBe('my-gateway')
    })

    test('rejects a request whose Account ID is blank', () => {
        expectInvalidRequest(() => buildPreparedRequest({ preset: cloudflarePreset(''), credential }))
    })
})
