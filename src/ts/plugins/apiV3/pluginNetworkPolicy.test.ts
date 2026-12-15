import { describe, expect, it } from 'vitest'
import { authorizePluginRequest, redactFetchLogUrl } from './pluginNetworkPolicy'

const policy = {
    keiUrl: 'https://kei.example/app/',
    comfyUrls: ['http://localhost:8188', 'http://comfy.example:8188/api'],
    providerActive: false,
} as const

describe('authorizePluginRequest', () => {
    it('allows only read-only same-origin assets for ordinary plugin requests', () => {
        expect(authorizePluginRequest('/assets/plugin/icon.png', { ...policy, method: 'GET' })).toEqual({
            url: 'https://kei.example/assets/plugin/icon.png',
            useServer: false,
        })
        expect(authorizePluginRequest('https://kei.example/assets/file.bin', { ...policy, method: 'HEAD' })).toEqual({
            url: 'https://kei.example/assets/file.bin',
            useServer: false,
        })
        for (const url of ['/api/characters', '/assets']) {
            expect(() => authorizePluginRequest(url, { ...policy, method: 'GET' })).toThrow()
        }
        expect(() => authorizePluginRequest('/assets/icon.png', { ...policy, method: 'POST' })).toThrow()
    })

    it('uses the direct route only for the configured Comfy bridge paths and methods', () => {
        expect(authorizePluginRequest('http://localhost:8188/prompt', { ...policy, method: 'POST' })).toEqual({
            url: 'http://localhost:8188/prompt',
            useServer: false,
        })
        expect(
            authorizePluginRequest('http://localhost:8188/view?filename=x.png', { ...policy, method: 'GET' }),
        ).toEqual({ url: 'http://localhost:8188/view?filename=x.png', useServer: false })
        expect(authorizePluginRequest('http://comfy.example:8188/api/prompt', { ...policy, method: 'POST' })).toEqual({
            url: 'http://comfy.example:8188/api/prompt',
            useServer: false,
        })
        expect(authorizePluginRequest('http://localhost:8188/queue', { ...policy, method: 'GET' })).toEqual({
            url: 'http://localhost:8188/queue',
            useServer: true,
        })
        expect(authorizePluginRequest('http://localhost:8188/history', { ...policy, method: 'POST' })).toEqual({
            url: 'http://localhost:8188/history',
            useServer: true,
        })
        expect(authorizePluginRequest('http://other.example:8188/prompt', { ...policy, method: 'POST' })).toEqual({
            url: 'http://other.example:8188/prompt',
            useServer: true,
        })
    })

    it('routes external traffic through the server, including Comfy requests from providers', () => {
        expect(authorizePluginRequest('https://api.example/v1/models', policy)).toEqual({
            url: 'https://api.example/v1/models',
            useServer: true,
        })
        expect(
            authorizePluginRequest('http://192.168.1.22:5000/v1/models', {
                ...policy,
                providerActive: true,
                method: 'GET',
            }),
        ).toEqual({ url: 'http://192.168.1.22:5000/v1/models', useServer: true })
        expect(
            authorizePluginRequest('http://localhost:8188/prompt', { ...policy, providerActive: true, method: 'POST' }),
        ).toEqual({ url: 'http://localhost:8188/prompt', useServer: true })
    })

    it('rejects non-HTTP URLs and embedded credentials', () => {
        expect(() =>
            authorizePluginRequest('javascript:alert(1)', { ...policy, providerActive: true, method: 'GET' }),
        ).toThrow()
        expect(() =>
            authorizePluginRequest('https://user:pass@api.example/v1', {
                ...policy,
                providerActive: true,
                method: 'GET',
            }),
        ).toThrow()
    })

    it('blocks upstream hosts and subdomains without matching unrelated hostnames', () => {
        for (const url of ['https://risuai.xyz/', 'https://sub.risuai.net/', 'https://SIONYW.COM./']) {
            expect(() => authorizePluginRequest(url, policy)).toThrow()
        }
        for (const url of ['https://notrisuai.xyz/', 'https://risuai.xyz.example/']) {
            expect(authorizePluginRequest(url, policy)).toEqual({ url, useServer: true })
        }
    })
})

describe('redactFetchLogUrl', () => {
    it('drops query, hash and credentials from parsable and malformed URLs', () => {
        for (const [input, expected] of [
            ['https://user:secret@api.example/v1/chat?key=secret#frag', 'https://api.example/v1/chat'],
            ['plugin://My%20Provider', 'plugin://My%20Provider'],
            ['https://user:secret@[bad]/v1?key=secret', 'https://[bad]/v1'],
            ['https:\\\\user:secret@[bad]/v1', 'https:\\\\[bad]/v1'],
            ['blob:https://user:secret@api.example/id', 'blob:https://api.example/id'],
        ])
            expect(redactFetchLogUrl(input)).toBe(expected)
    })
})
