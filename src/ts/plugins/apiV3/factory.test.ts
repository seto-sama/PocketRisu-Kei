// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SandboxHost } from './factory'
import { loadV3Plugins, resetAllPluginPermissions } from './v3.svelte'
import { DBState } from '../../stores.svelte'
import { forageStorage } from '../../storage/client'
import { applyKeiClipboardChoice, keiClipboard, keiClipboardPicker } from '../../clipboard/keiClipboard.svelte'
import * as alerts from '../../alert.svelte'
import { tick } from 'svelte'

afterEach(async () => {
  await loadV3Plugins([])
  keiClipboard.entries = []
  keiClipboardPicker.open = false
  keiClipboardPicker.target = null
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
  // A proxy collected after teardown would post to a parent that no longer exists.
  Object.assign(guestGlobal, { MessageChannel, ReadableStream, FinalizationRegistry: undefined })
  guestDocument.execCommand = vi.fn(() => false)
  const messages: { type: string; summary?: unknown }[] = []
  function cloneMessage(data: unknown, transfer: Transferable[]) {
    const ports = transfer.filter(item => 'postMessage' in item)
    return structuredClone({ data, ports }, { transfer })
  }
  vi.spyOn(parentGlobal, 'postMessage').mockImplementation(
    (data: unknown, _origin?: string | WindowPostMessageOptions, transfer: Transferable[] = []) => {
      if (data && typeof data === 'object' && 'type' in data && typeof data.type === 'string') {
        messages.push({ type: data.type, summary: 'summary' in data ? data.summary : undefined })
      }
      window.dispatchEvent(new MessageEvent('message', { source: guestWindow, ...cloneMessage(data, transfer) }))
    },
  )
  vi.spyOn(guestGlobal, 'postMessage').mockImplementation(
    (data: unknown, _origin?: string | WindowPostMessageOptions, transfer: Transferable[] = []) => {
      guestGlobal.dispatchEvent(new MessageEvent('message', { source: parentGlobal, ...cloneMessage(data, transfer) }))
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
  it('runs plugin code that contains script tags and HTML comments', async () => {
    const report = vi.fn(async (..._values: unknown[]) => {})
    const host = new SandboxHost({ report, _getPropertiesForInitialization: () => ({ list: [] }) })
    runGuestBridge(host, `await risuai.report('<!-- <script>a</script>', '</SCRIPT>', /<!--/u.test('<!--'))`)
    await expect.poll(() => report.mock.calls).toEqual([['<!-- <script>a</script>', '</SCRIPT>', true]])
    // An unclosed comment before a script tag would swallow the real closing tag.
    expect(document.querySelector('iframe')!.srcdoc).not.toContain('<!--')
    host.terminate()
  })

  it('bridges paste and history choices into plugin fields and follows the clipboard setting', async () => {
    const entry = { id: 'synthetic', text: 'Kei text', createdAt: 1, pinned: false }
    DBState.db.keiClipboard = true
    DBState.db.hotkeys = [{ action: 'keiClipboard', key: 'v', ctrl: true, shift: true }]
    keiClipboard.entries = [entry]
    vi.spyOn(forageStorage, 'fetchKeiClipboard').mockResolvedValue({ entries: [entry] })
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
    applyKeiClipboardChoice({ ...entry, text: 'history' }, keiClipboardPicker.target)
    await expect.poll(() => field.value).toBe('before historyafter')
    DBState.db.keiClipboard = false
    await tick()
    expect(paste().defaultPrevented).toBe(false)
  })

  it('delivers host abort until the last provider stream ends', async () => {
    let provider!: (signal: AbortSignal) => Promise<Record<'first' | 'second' | 'failed', ReadableStream>>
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
                return {
                    first: new ReadableStream({ start(c) { c.close() } }),
                    second: new ReadableStream(),
                    failed: new ReadableStream({ start(c) { c.error(new Error('synthetic failure')) } }),
                }
            })
        `,
    )
    await expect.poll(() => provider).toBeTypeOf('function')
    const controller = new AbortController()
    const streams = await provider(controller.signal)
    await streams.first.getReader().read()
    await expect(streams.failed.getReader().read()).rejects.toThrow('synthetic failure')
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

  it('reports element and text changes through plugin mutation callbacks', async () => {
    vi.spyOn(forageStorage, 'getItem').mockResolvedValue(null)
    vi.spyOn(forageStorage, 'setItem').mockResolvedValue(undefined)
    vi.spyOn(forageStorage, 'removeItem').mockResolvedValue(undefined)
    vi.spyOn(alerts, 'alertConfirm').mockResolvedValue(true)
    const target = document.createElement('div')
    target.id = 'observed'
    const text = document.createTextNode('before')
    const detachedText = document.createTextNode('before')
    target.append(document.createElement('p'), text, detachedText)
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
            await observer.observe(target, { childList: true, characterData: true, subtree: true });
        `)
    text.data = 'after'
    detachedText.data = 'after'
    detachedText.remove()
    target.querySelector('p').replaceWith(document.createElement('span'))
    await vi.waitFor(() => {
      const records = messages.find(message => message.type === 'test-records')?.summary
      if (!Array.isArray(records)) throw new Error('Missing mutation records')
      expect(records.flatMap((record: { added: string[] }) => record.added)).toEqual(['SPAN'])
      expect(records.flatMap((record: { removed: string[] }) => record.removed)).toEqual(['P'])
      expect(records).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'childList', target: 'DIV' })]))
      expect(records.filter((record: { type: string }) => record.type === 'characterData')).toEqual([
        { type: 'characterData', target: 'DIV', added: [], removed: [] },
      ])
    })
    await resetAllPluginPermissions()
  })
})
