import { COMFY_HTTP_ROUTES, createComfyUrl } from 'src/ts/network/comfyUrl'

export interface PluginNetworkPolicyOptions {
    keiUrl: string
    comfyUrls: readonly string[]
    providerActive: boolean
    method?: string
}

const allowedMethods = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'])
const upstreamBlockedHosts = ['risuai.xyz', 'risuai.net', 'sionyw.com']

function parseHttpUrl(input: string, base?: string): URL {
    const url = new URL(input, base)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new Error('Plugin network requests must use HTTP or HTTPS')
    }
    if (url.username || url.password) {
        throw new Error('Plugin network request URLs cannot contain credentials')
    }
    return url
}

function isComfyBridgeRequest(url: URL, baseUrl: string, method: string): boolean {
    try {
        return COMFY_HTTP_ROUTES.some(([path, expectedMethod]) => {
            if (method !== expectedMethod) return false
            const endpoint = createComfyUrl(baseUrl, path)
            return url.origin === endpoint.origin
                && url.pathname === endpoint.pathname
        })
    } catch {
        return false
    }
}

export function authorizePluginRequest(
    input: string,
    options: PluginNetworkPolicyOptions,
): { url: string, useServer: boolean } {
    if (typeof input !== 'string' || input.length === 0) {
        throw new Error('Plugin network request URL is required')
    }
    const kei = parseHttpUrl(options.keiUrl)
    const url = parseHttpUrl(input, kei.href)
    const hostname = url.hostname.replace(/\.+$/, '')
    const blocked = upstreamBlockedHosts.find(host => hostname === host || hostname.endsWith(`.${host}`))
    if (blocked) throw new Error(`Requests to ${blocked} are blocked for security reasons`)
    const method = (options.method ?? 'GET').toUpperCase()
    if (!allowedMethods.has(method)) throw new Error(`Plugin network method ${method} is not allowed`)

    if (url.origin === kei.origin) {
        if ((method === 'GET' || method === 'HEAD') && /^\/assets\/.+/.test(url.pathname)) {
            return { url: url.href, useServer: false }
        }
        throw new Error('Plugin requests to Kei are limited to read-only assets')
    }

    if (!options.providerActive && options.comfyUrls.some(baseUrl => isComfyBridgeRequest(url, baseUrl, method))) {
        return { url: url.href, useServer: false }
    }
    // The server checks public egress and configured private endpoints even outside provider calls.
    return { url: url.href, useServer: true }
}

/** Plugins see request logs without query, hash or userinfo, which can carry credentials. */
export function redactFetchLogUrl(raw: unknown): string {
    const text = String(raw ?? '').split(/[?#]/, 1)[0]
    try {
        const url = new URL(text)
        if (url.origin !== 'null' && url.protocol !== 'blob:') return url.origin + url.pathname
    } catch {}
    return text.replace(/[^/\\]*@/g, '')
}
