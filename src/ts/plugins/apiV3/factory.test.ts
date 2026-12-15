// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SandboxHost } from './factory'
import { loadV3Plugins, resetAllPluginPermissions } from './v3.svelte'
import { DBState } from '../../stores.svelte'
import { forageStorage } from '../../storage/autoStorage'
import { applyKeiClipboardChoice, keiClipboard, keiClipboardPicker } from '../../clipboard/keiClipboard.svelte'
import * as alerts from '../../alert.svelte'
import { tick } from 'svelte'

afterEach(async () => {
    await loadV3Plugins([])
    keiClipboard.entries = []
    keiClipboardPicker.open = false
    vi.restoreAllMocks()
    document.body.replaceChildren()
    localStorage.clear()
})

describe('SandboxHost lifecycle', () => {
    it('stops serving RPC requests after the plugin is terminated', async () => {
        const iframe = document.createElement('iframe')
        document.body.appendChild(iframe)
        const ping = vi.fn(async () => 'pong')
        const host = new SandboxHost({ ping })

        host.run(iframe, '')
        let resolveResponse!: (message: unknown) => void
        const responsePromise = new Promise<unknown>(resolve => {
            resolveResponse = resolve
        })
        const postMessage = vi.spyOn(iframe.contentWindow!, 'postMessage').mockImplementation((message: unknown) => {
            resolveResponse(message)
        })
        const sendRequest = (reqId: string) =>
            window.dispatchEvent(
                new MessageEvent('message', {
                    source: iframe.contentWindow,
                    data: { type: 'CALL_ROOT', reqId, method: 'ping', args: [] },
                }),
            )

        sendRequest('before-termination')
        await expect(responsePromise).resolves.toMatchObject({
            type: 'RESPONSE',
            reqId: 'before-termination',
            result: 'pong',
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
        const value: { buffer: ArrayBuffer; view: Uint8Array; self?: unknown; map?: Map<string, Uint8Array> } = {
            buffer: backing,
            view: new Uint8Array(backing),
        }
        value.self = value
        value.map = new Map([['view', value.view]])
        const host = new SandboxHost({ read: () => value })
        host.run(iframe, '')

        const responsePromise = new Promise<{ error?: string; result: typeof value }>(resolve => {
            vi.spyOn(iframe.contentWindow!, 'postMessage').mockImplementation(
                (
                    message: { error?: string; result: typeof value },
                    _origin?: string | WindowPostMessageOptions,
                    transfer?: Transferable[],
                ) => {
                    resolve(structuredClone(message, { transfer }))
                },
            )
        })
        window.dispatchEvent(
            new MessageEvent('message', {
                source: iframe.contentWindow,
                data: { type: 'CALL_ROOT', reqId: 'read-binary', method: 'read', args: [] },
            }),
        )

        const response = await responsePromise
        expect(response.error).toBeUndefined()
        const received = response.result
        expect(received.self).toBe(received)
        expect(received.map.get('view').buffer).toBe(received.buffer)
        expect(Array.from(received.view)).toEqual([1, 2, 3, 4])
        host.terminate()
    })
})

function runGuestBridge(host: SandboxHost, userCode: string) {
    const iframe = document.createElement('iframe')
    document.body.appendChild(iframe)
    host.run(iframe, userCode)
    return startGuestBridge(iframe)
}

// Execute srcdoc manually; happy-dom's postMessage omits MessageEvent.source.
function startGuestBridge(iframe: HTMLIFrameElement) {
    const guestWindow = iframe.contentWindow! as typeof window
    const guestGlobal = guestWindow.eval('window') as Window
    const parentGlobal = guestWindow.eval('window.parent') as Window
    const guestDocument = iframe.contentDocument!
    Object.assign(guestGlobal, { MessageChannel, ReadableStream })
    guestDocument.execCommand = vi.fn(() => false)
    const messages: { type: string; summary?: unknown }[] = []
    function cloneMessage(data: unknown, transfer: Transferable[]) {
        const ports = transfer.filter(item => 'postMessage' in item)
        return structuredClone({ data, ports }, { transfer })
    }
    vi.spyOn(parentGlobal, 'postMessage').mockImplementation(
        (data: unknown, _origin?: string | WindowPostMessageOptions, transfer: Transferable[] = []) => {
            if (data && typeof data === 'object' && 'type' in data && typeof data.type === 'string')
                messages.push({ type: data.type, summary: 'summary' in data ? data.summary : undefined })
            window.dispatchEvent(new MessageEvent('message', { source: guestWindow, ...cloneMessage(data, transfer) }))
        },
    )
    vi.spyOn(guestGlobal, 'postMessage').mockImplementation(
        (data: unknown, _origin?: string | WindowPostMessageOptions, transfer: Transferable[] = []) => {
            guestGlobal.dispatchEvent(
                new MessageEvent('message', { source: parentGlobal, ...cloneMessage(data, transfer) }),
            )
        },
    )
    const script = new DOMParser()
        .parseFromString(iframe.srcdoc, 'text/html')
        .querySelector('script[nonce]')!.textContent!
    guestWindow.eval(script)
    return { events: guestGlobal, messages, document: guestDocument }
}

async function runPluginGuest(script = '') {
    await loadV3Plugins([
        {
            name: 'synthetic-plugin',
            version: '3.0',
            enabled: true,
            arguments: {},
            realArg: {},
            customLink: [],
            argMeta: {},
            script: `${script}\nwindow.parent.postMessage({ type: 'test-ready' }, '*')`,
        },
    ])
    const iframe = document.querySelector('iframe')!
    const bridge = startGuestBridge(iframe)
    await expect.poll(() => bridge.messages.map(message => message.type)).toContain('test-ready')
    return { ...bridge, iframe }
}

describe('SandboxHost guest bridge', () => {
    it('bridges paste and history choices into plugin fields and follows the clipboard setting', async () => {
        const entry = { id: 'synthetic', text: 'Kei text', createdAt: 1, pinned: false }
        DBState.db.keiClipboard = true
        DBState.db.hotkeys = [{ action: 'keiClipboard', key: 'v', ctrl: true, shift: true }]
        keiClipboard.entries = [entry]
        await forageStorage.Init()
        vi.spyOn(forageStorage.realStorage, 'fetchKeiClipboard').mockResolvedValue({ entries: [entry] })
        const { events, document: guestDocument, iframe } = await runPluginGuest()
        const field = guestDocument.createElement('textarea')
        field.value = 'before after'
        guestDocument.body.appendChild(field)
        field.focus()
        field.setSelectionRange(7, 7)
        const paste = (text = '') => {
            const clipboardData = new DataTransfer()
            clipboardData.setData('text/plain', text)
            const event = new ClipboardEvent('paste', { clipboardData, cancelable: true })
            Object.defineProperty(event, 'isTrusted', { value: true })
            events.dispatchEvent(event)
            return event
        }
        iframe.focus()
        expect(paste().defaultPrevented).toBe(true)
        await expect.poll(() => field.value).toBe('before Kei textafter')

        field.setSelectionRange(7, 15)
        const keydown = new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, shiftKey: true, cancelable: true })
        Object.defineProperty(keydown, 'isTrusted', { value: true })
        events.dispatchEvent(keydown)
        await expect.poll(() => keiClipboardPicker.open).toBe(true)
        const search = document.createElement('input')
        document.body.appendChild(search)
        search.focus()
        keiClipboardPicker.open = false
        applyKeiClipboardChoice({ ...entry, text: 'history' })
        await expect.poll(() => field.value).toBe('before historyafter')

        DBState.db.keiClipboard = false
        await tick()
        expect(paste().defaultPrevented).toBe(false)
    })

    it('exposes only supported methods and allows awaiting the API', async () => {
        const report = vi.fn()
        const host = new SandboxHost({
            _getPropertiesForInitialization: () => ({ list: [] }),
            _getAliases: () => ({}),
            report,
        })
        runGuestBridge(
            host,
            `
            const api = await window.risuai
            await api.report(typeof api.missing, typeof api.then, typeof api.toString)
        `,
        )
        await expect.poll(() => report.mock.calls).toEqual([['undefined', 'undefined', 'undefined']])
        host.terminate()
    })

    it('delivers host abort until the last provider stream ends', async () => {
        let provider!: (signal: AbortSignal) => Promise<{ first: ReadableStream; second: ReadableStream }>
        const aborted = vi.fn()
        const host = new SandboxHost({
            _getPropertiesForInitialization: () => ({ list: [] }),
            _getAliases: () => ({}),
            listen: (fn: typeof provider) => {
                provider = fn
            },
            aborted,
        })
        runGuestBridge(
            host,
            `
            await window.risuai.listen(signal => {
                signal.onabort = () => window.risuai.aborted()
                return { first: new ReadableStream({ start(c) { c.close() } }), second: new ReadableStream() }
            })
        `,
        )
        await expect.poll(() => provider).toBeTypeOf('function')
        const controller = new AbortController()
        const streams = await provider(controller.signal)
        await streams.first.getReader().read()
        controller.abort()
        await expect.poll(() => aborted.mock.calls.length).toBe(1)
        await streams.second.cancel()
        host.terminate()
    })

    it('forwards guest abort after headers and releases signals after EOF', async () => {
        const signals: AbortSignal[] = []
        const host = new SandboxHost({
            _getPropertiesForInitialization: () => ({ list: [] }),
            _getAliases: () => ({}),
            nativeFetch: ({ signal }: RequestInit) => {
                signals.push(signal!)
                return new Response(signals.length === 1 ? 'done' : new ReadableStream())
            },
        })
        runGuestBridge(
            host,
            `
            const first = new AbortController()
            await (await window.risuai.nativeFetch({ signal: first.signal })).text()
            first.abort()
            const second = new AbortController()
            const response = await window.risuai.nativeFetch({ signal: second.signal })
            second.abort()
            await response.body.cancel()
        `,
        )
        await expect.poll(() => signals.map(s => s.aborted)).toEqual([false, true])
        host.terminate()
    })

    async function hostWithHungCallback() {
        let callback!: (...args: unknown[]) => Promise<unknown>
        const host = new SandboxHost({
            _getPropertiesForInitialization: () => ({ list: [] }),
            _getAliases: () => ({}),
            listen: (registered: typeof callback) => {
                callback = registered
            },
        })
        runGuestBridge(host, `await window.risuai.listen(() => new Promise(() => {}))`)
        await expect.poll(() => callback).toBeTypeOf('function')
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
        const onUnhandled = (reason: unknown) => {
            unhandled.push(reason)
        }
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

    it('reports added and removed elements through plugin mutation callbacks', async () => {
        await forageStorage.Init()
        vi.spyOn(forageStorage, 'getItem').mockResolvedValue(null)
        vi.spyOn(forageStorage, 'setItem').mockResolvedValue(null)
        vi.spyOn(forageStorage, 'removeItem').mockResolvedValue(undefined)
        vi.spyOn(alerts, 'alertConfirm').mockResolvedValue(true)
        const target = document.createElement('div')
        target.id = 'observed'
        target.appendChild(document.createElement('p'))
        document.body.appendChild(target)
        const { messages } = await runPluginGuest(`
            const root = await window.risuai.getRootDocument();
            const target = await root.querySelector('#observed');
            const observer = await window.risuai.createMutationObserver(async (mutations) => {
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
                window.parent.postMessage({ type: 'test-records', summary }, '*')
            });
            await observer.observe(target, { childList: true });
        `)
        target.replaceChildren(document.createElement('span'))
        await vi.waitFor(() => {
            const records = messages.find(message => message.type === 'test-records')?.summary
            if (!Array.isArray(records)) throw new Error('Missing mutation records')
            expect(records.flatMap((record: { added: string[] }) => record.added)).toEqual(['SPAN'])
            expect(records.flatMap((record: { removed: string[] }) => record.removed)).toEqual(['P'])
            expect(records).toEqual(
                expect.arrayContaining([expect.objectContaining({ type: 'childList', target: 'DIV' })]),
            )
        })
        await resetAllPluginPermissions()
    })
})
