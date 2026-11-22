import { afterEach, describe, expect, it, vi } from 'vitest'
import { SandboxHost } from './factory'

describe('SandboxHost lifecycle', () => {
    afterEach(() => {
        vi.restoreAllMocks()
        document.body.replaceChildren()
    })

    it('stops serving RPC requests after the plugin is terminated', async () => {
        const iframe = document.createElement('iframe')
        document.body.appendChild(iframe)
        const ping = vi.fn(async () => 'pong')
        const host = new SandboxHost({ ping })

        host.run(iframe, '')
        let resolveResponse!: (message: any) => void
        const responsePromise = new Promise<any>(resolve => { resolveResponse = resolve })
        const postMessage = vi.spyOn(iframe.contentWindow!, 'postMessage').mockImplementation((message: any) => {
            resolveResponse(message)
        })
        const sendRequest = (reqId: string) => window.dispatchEvent(new MessageEvent('message', {
            source: iframe.contentWindow,
            data: { type: 'CALL_ROOT', reqId, method: 'ping', args: [] },
        }))

        sendRequest('before-termination')
        await expect(responsePromise).resolves.toMatchObject({
            type: 'RESPONSE', reqId: 'before-termination', result: 'pong',
        })
        expect(ping).toHaveBeenCalledOnce()

        host.terminate()
        postMessage.mockClear()
        sendRequest('after-termination')
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(ping).toHaveBeenCalledOnce()
        expect(postMessage).not.toHaveBeenCalled()
    })

    it('emits the configured CSP and uses its nonce in the bootstrap script', () => {
        const iframe = document.createElement('iframe')
        document.body.appendChild(iframe)
        const host = new SandboxHost({})
        host.run(iframe, '')

        const csp = iframe.getAttribute('csp')!
        const srcdoc = new DOMParser().parseFromString(iframe.srcdoc, 'text/html')
        expect(srcdoc.querySelector('meta#csp-meta')?.getAttribute('content')).toBe(csp)
        const nonce = srcdoc.querySelector('script[nonce]')?.getAttribute('nonce')
        expect(nonce).toBeTruthy()
        expect(csp).toContain(`'nonce-${nonce}'`)
        expect(csp).toContain("connect-src 'none'")
        expect(csp).toContain(`img-src ${window.location.origin}/assets/ data: blob:`)
        expect(csp).toContain('font-src * data: blob:')

        host.terminate()
    })

    it('returns cyclic values with shared binary buffers intact', async () => {
        const iframe = document.createElement('iframe')
        document.body.appendChild(iframe)
        const backing = new ArrayBuffer(4)
        new Uint8Array(backing).set([1, 2, 3, 4])
        const value: any = { buffer: backing, view: new Uint8Array(backing) }
        value.self = value
        value.map = new Map([['view', value.view]])
        const host = new SandboxHost({ read: () => value })
        host.run(iframe, '')

        const responsePromise = new Promise<any>(resolve => {
            vi.spyOn(iframe.contentWindow!, 'postMessage').mockImplementation((message: any, _origin?: string | WindowPostMessageOptions, transfer?: Transferable[]) => {
                resolve(structuredClone(message, { transfer }))
            })
        })
        window.dispatchEvent(new MessageEvent('message', {
            source: iframe.contentWindow,
            data: { type: 'CALL_ROOT', reqId: 'read-binary', method: 'read', args: [] },
        }))

        const response = await responsePromise
        expect(response.error).toBeUndefined()
        const received = response.result
        expect(received.self).toBe(received)
        expect(received.map.get('view').buffer).toBe(received.buffer)
        expect(Array.from(received.view)).toEqual([1, 2, 3, 4])
        host.terminate()
    })
})

// happy-dom does not load iframe documents, so the srcdoc bootstrap runs against a fake guest window.
function runGuestBridge(host: SandboxHost, userCode: string) {
    const iframe = document.createElement('iframe')
    document.body.appendChild(iframe)
    host.run(iframe, userCode)
    const hostWindow = iframe.contentWindow!
    const guestEvents = new EventTarget()
    const toHost = {
        postMessage: (data: unknown, _origin: string, transfer: Transferable[] = []) => {
            window.dispatchEvent(new MessageEvent('message', { source: hostWindow, data: structuredClone(data, { transfer }) }))
        },
    }
    vi.spyOn(hostWindow, 'postMessage').mockImplementation(((data: unknown, _origin: string, transfer: Transferable[] = []) => {
        guestEvents.dispatchEvent(new MessageEvent('message', { source: toHost as any, data: structuredClone(data, { transfer }) }))
    }) as any)
    const guest = {
        parent: toHost,
        postMessage: () => {},
        addEventListener: guestEvents.addEventListener.bind(guestEvents),
        removeEventListener: guestEvents.removeEventListener.bind(guestEvents),
    }
    const script = new DOMParser().parseFromString(iframe.srcdoc, 'text/html').querySelector('script[nonce]')!.textContent!
    new Function('window', script)(guest)
}

class FakeSafeArray<T> {
    __classType = 'REMOTE_REQUIRED' as const
    private items: T[]
    constructor(items: T[]) { this.items = items }
    at(index: number) { return this.items.at(index) }
    length() { return this.items.length }
}

class FakeSafeElement {
    __classType = 'REMOTE_REQUIRED' as const
    private name: string
    constructor(name: string) { this.name = name }
    nodeName() { return this.name }
}

class FakeMutationRecord {
    __classType = 'REMOTE_REQUIRED' as const
    getType() { return 'childList' }
    getTarget() { return new FakeSafeElement('BODY') }
    getAddedNodes() { return new FakeSafeArray([new FakeSafeElement('DIV')]) }
    getRemovedNodes() { return new FakeSafeArray([new FakeSafeElement('SPAN'), new FakeSafeElement('P')]) }
}

describe('SandboxHost guest bridge', () => {
    afterEach(() => {
        vi.restoreAllMocks()
        document.body.replaceChildren()
    })

    async function hostWithHungCallback() {
        let callback!: (...args: unknown[]) => Promise<unknown>
        const host = new SandboxHost({
            _getPropertiesForInitialization: () => ({ list: [] }),
            _getAliases: () => ({}),
            listen: (registered: typeof callback) => { callback = registered },
        })
        runGuestBridge(host, `await window.risuai.listen(() => new Promise(() => {}))`)
        await vi.waitFor(() => expect(callback).toBeTypeOf('function'))
        return { host, callback }
    }

    it('rejects callbacks pending at terminate and called after it', async () => {
        const { host, callback } = await hostWithHungCallback()
        const pending = callback('x')
        host.terminate()

        await expect(pending).rejects.toThrow('Sandbox terminated')
        await expect(callback('x')).rejects.toThrow('Sandbox terminated')
    })

    it('does not raise unhandled rejections for calls nobody awaits', async () => {
        const unhandled: unknown[] = []
        const onUnhandled = (reason: unknown) => { unhandled.push(reason) }
        process.on('unhandledRejection', onUnhandled)
        try {
            const { host, callback } = await hostWithHungCallback()
            void callback('pending at terminate')
            host.terminate()
            void callback('after terminate')
            await new Promise(resolve => setTimeout(resolve, 10))
            expect(unhandled).toEqual([])
        } finally {
            process.off('unhandledRejection', onUnhandled)
        }
    })

    it('passes host safe classes to plugin callbacks as usable remote refs', async () => {
        let observerCallback!: (records: unknown) => Promise<unknown>
        let report!: (value: unknown) => void
        const reported = new Promise<unknown>(resolve => { report = resolve })
        const host = new SandboxHost({
            _getPropertiesForInitialization: () => ({ list: [] }),
            _getAliases: () => ({}),
            observe: (callback: typeof observerCallback) => { observerCallback = callback },
            report: (value: unknown) => report(value),
        })
        runGuestBridge(host, `
            await window.risuai.observe(async (mutations) => {
                const records = await window.risuai.unwarpSafeArray(mutations)
                const summary = []
                for (const record of records) {
                    const names = async (nodes) => Promise.all(
                        (await window.risuai.unwarpSafeArray(nodes)).map(node => node.nodeName()))
                    summary.push({
                        type: await record.getType(),
                        target: await (await record.getTarget()).nodeName(),
                        added: await names(await record.getAddedNodes()),
                        removed: await names(await record.getRemovedNodes()),
                    })
                }
                await window.risuai.report(summary)
            })
        `)
        await vi.waitFor(() => expect(observerCallback).toBeTypeOf('function'))

        await observerCallback(new FakeSafeArray([new FakeMutationRecord()]))

        await expect(reported).resolves.toEqual([
            { type: 'childList', target: 'BODY', added: ['DIV'], removed: ['SPAN', 'P'] },
        ])
        host.terminate()
    })
})
