// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SandboxHost } from './factory'
import { loadV3Plugins, resetAllPluginPermissions } from './v3.svelte'
import { DBState, overlayState } from '../../stores.svelte'
import { tap } from '../../gui/__testTouch'
import { requestEscapeAction } from '../../gui/escapeKey'
import { installAppInput } from '../../hotkey'
import { defaultMobileGestures } from '../../defaulthotkeys'
import { forageStorage } from '../../storage/client'
import { keiClipboard } from '../../clipboard/keiClipboard.svelte'
import * as alerts from '../../alert.svelte'

afterEach(async () => {
  await loadV3Plugins([])
  overlayState.commandPalette = null
  keiClipboard.entries = []
  vi.restoreAllMocks()
  document.body.replaceChildren()
  localStorage.clear()
})

describe('SandboxHost lifecycle', () => {
  it('stops serving RPC requests after the plugin is terminated', async () => {
    const iframe = document.body.appendChild(document.createElement('iframe'))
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
    const iframe = document.body.appendChild(document.createElement('iframe'))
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

function runGuestBridge(api: Record<string, unknown>, userCode: string) {
  const host = new SandboxHost({
    _getPropertiesForInitialization: () => ({ list: [] }),
    _getAliases: () => ({}),
    ...api,
  })
  const iframe = document.body.appendChild(document.createElement('iframe'))
  host.run(iframe, userCode)
  startGuestBridge(iframe)
  return host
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

async function runPluginGuest(script = 'await risuai.showContainer()') {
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
  function dispatch(event: Event, trusted: boolean) {
    if (trusted) Object.defineProperty(event, 'isTrusted', { value: true })
    bridge.events.dispatchEvent(event)
    return event.defaultPrevented
  }
  const press = (key: string, modifiers: KeyboardEventInit = {}, trusted = true) =>
    dispatch(new KeyboardEvent('keydown', { key, cancelable: true, ...modifiers }), trusted)
  const transfer = (type: string, trusted = true) =>
    dispatch(new ClipboardEvent(type, { clipboardData: new DataTransfer(), cancelable: true }), trusted)
  return { ...bridge, iframe, press, transfer }
}

describe('SandboxHost guest bridge', () => {
  beforeEach(() => {
    Object.assign(DBState.db, { hotkeys: [], mobileGestures: { ...defaultMobileGestures }, keiClipboard: true })
  })

  const paletteScope = () => overlayState.commandPalette?.page.scope

  it('lets a focused plugin handle Escape before invoking its visible close button', async () => {
    const {
      iframe,
      press,
      document: guest,
    } = await runPluginGuest(`
      document.body.innerHTML = '<button aria-label="Close"></button><button hidden>Close</button>'
      document.querySelector('button').onclick = () => {
        document.body.replaceChildren()
        risuai.hideContainer()
      }
      window.addEventListener('keydown', event => event.preventDefault(), { once: true })
      await risuai.showContainer()
    `)
    iframe.focus()
    press('Escape')
    press('Escape', {}, false)
    press('Escape', { isComposing: true })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(guest.body.childElementCount).toBe(2)
    press('Escape')
    await expect.poll(() => iframe.style.display).toBe('none')
    expect(guest.body.childElementCount).toBe(0)
  })

  it('sends Back through the guest before dismissing a fullscreen plugin without a close button', async ({
    onTestFinished,
  }) => {
    onTestFinished(installAppInput())
    const { iframe, document: guest } = await runPluginGuest(`
      const panel = document.body.appendChild(document.createElement('button'))
      panel.addEventListener('keydown', event => {
        event.stopPropagation()
        panel.remove()
      })
      await risuai.showContainer()
      panel.focus()
    `)
    const underlying = document.body.appendChild(document.createElement('button'))
    underlying.dataset.risuDialogClose = ''
    underlying.onclick = vi.fn()
    underlying.focus()
    expect(requestEscapeAction()).toBe(true)
    await expect.poll(() => guest.querySelector('button')).toBeNull()
    expect(iframe.style.display).toBe('block')
    expect(requestEscapeAction()).toBe(true)
    await expect.poll(() => iframe.style.display).toBe('none')
    expect(underlying.onclick).not.toHaveBeenCalled()
    expect(requestEscapeAction()).toBe(true)
    expect(underlying.onclick).toHaveBeenCalledOnce()
  })

  it('runs plugin code that contains script tags and HTML comments', async () => {
    const report = vi.fn(async (..._values: unknown[]) => {})
    const host = runGuestBridge(
      { report },
      `await risuai.report('<!-- <script>a</script>', '</SCRIPT>', /<!--/u.test('<!--'))`,
    )
    await expect.poll(() => report.mock.calls).toEqual([['<!-- <script>a</script>', '</SCRIPT>', true]])
    // An unclosed comment before a script tag would swallow the real closing tag.
    expect(document.querySelector('iframe')!.srcdoc).not.toContain('<!--')
    host.terminate()
  })

  it('keeps RisuAI storage APIs callable while excluding Kei input from plugin RPC', async () => {
    const { events, messages } = await runPluginGuest(`
      await risuai.pluginStorage.setItem('sample', 'stored')
      const summary = await Risuai._getPluginStorage('sample')
      await risuai.pluginStorage.removeItem('sample')
      parent.postMessage({ type: 'storage', summary }, '*')
    `)
    expect(messages).toContainEqual({ type: 'storage', summary: 'stored' })
    const api = (events as Window & { risuai: Record<string, unknown> }).risuai
    expect(api.safeLocalStorage).toMatchObject({ getItem: expect.any(Function) })
    expect(api._openKeiClipboardPicker).toBeUndefined()
    expect(api._subscribeKeiClipboard).toBeUndefined()
    expect(api._resolveKeiClipboardPaste).toBeUndefined()
  })

  it('opens the configured palette page from a plugin without an editable field', async () => {
    DBState.db.hotkeys = [
      { action: 'quickMenu', key: 'k', ctrl: true },
      { action: 'keiClipboard', key: 'v', ctrl: true, alt: true },
    ]
    const { press, iframe } = await runPluginGuest()
    iframe.focus()
    // The app must resolve the input against its current bindings when it arrives.
    expect(press('k', { ctrlKey: true })).toBe(true)
    DBState.db.hotkeys[0].disabled = true
    expect(press('v', { ctrlKey: true, altKey: true })).toBe(true)
    await expect.poll(() => overlayState.commandPalette).toMatchObject({ page: { scope: 'clipboard' }, target: null })
    overlayState.commandPalette = null
    DBState.db.hotkeys[0].disabled = false
    DBState.db.keiClipboard = false
    await expect.poll(() => press('v', { ctrlKey: true, altKey: true })).toBe(false)
    expect(press('k', { ctrlKey: true })).toBe(true)
    await expect.poll(paletteScope).toBe('all')
  })

  it('leaves ordinary typing and synthetic shortcuts inside the plugin', async () => {
    DBState.db.hotkeys = [{ action: 'quickMenu', key: 'k' }]
    const { document: guest, iframe, press } = await runPluginGuest()
    iframe.focus()
    const field = guest.body.appendChild(guest.createElement('div'))
    field.contentEditable = 'true'
    field.tabIndex = 0
    field.focus()
    expect(press('k')).toBe(false)
    field.blur()
    expect(press('k', {}, false)).toBe(false)
    expect(press('k')).toBe(true)
    await expect.poll(paletteScope).toBe('all')
  })

  it('opens palette pages on fullscreen plugin taps before the iframe has focus', async () => {
    DBState.db.mobileGestures.twoFingerTap = 'undo'
    const { document: guest, events, iframe } = await runPluginGuest()
    // A multi-touch tap doesn't synthesize a click, and happy-dom doesn't focus the frame from its window.
    vi.spyOn(events, 'focus').mockImplementation(() => iframe.focus())
    expect(document.activeElement).not.toBe(iframe)
    expect(tap(3, guest.body)).toBe(true)
    await expect.poll(paletteScope).toBe('all')
    overlayState.commandPalette = null
    expect(tap(2, guest.body)).toBe(false)
    const field = guest.body.appendChild(guest.createElement('textarea'))
    DBState.db.mobileGestures.twoFingerTap = 'keiClipboard'
    await expect.poll(() => tap(2, field)).toBe(true)
    await expect.poll(paletteScope).toBe('clipboard')
    overlayState.commandPalette!.target!('chosen')
    await expect.poll(() => field.value).toBe('chosen')
  })

  it('shares copy, cut, paste and palette selections with the focused plugin', async () => {
    const entry = { id: 'synthetic', text: 'Kei text', createdAt: 1, pinned: false }
    DBState.db.hotkeys = [{ action: 'quickMenu', key: 'k', ctrl: true }]
    const save = vi.spyOn(forageStorage, 'addKeiClipboardEntry').mockResolvedValue({ entries: [entry] })
    const { transfer, document: guestDocument, iframe, press } = await runPluginGuest()
    const field = guestDocument.body.appendChild(guestDocument.createElement('textarea'))
    field.value = 'before Kei textafter'
    field.focus()
    field.setSelectionRange(7, 15)
    iframe.focus()
    expect(transfer('copy', false)).toBe(false)
    expect(transfer('copy')).toBe(true)
    await expect.poll(() => save.mock.calls.map(([text]) => text)).toEqual([entry.text])
    expect(guestDocument.execCommand).not.toHaveBeenCalled()
    expect(transfer('cut')).toBe(true)
    expect(guestDocument.execCommand).toHaveBeenCalledWith('delete')
    await expect.poll(() => save.mock.calls.length).toBe(2)
    field.value = 'before after'
    field.setSelectionRange(7, 7)
    expect(transfer('paste')).toBe(true)
    await expect.poll(() => field.value).toBe('before Kei textafter')
    field.setSelectionRange(7, 15)
    expect(press('k', { ctrlKey: true })).toBe(true)
    await expect.poll(paletteScope).toBe('all')
    document.body.appendChild(document.createElement('input')).focus()
    const target = overlayState.commandPalette!.target!
    overlayState.commandPalette = null
    target('history')
    await expect.poll(() => field.value).toBe('before historyafter')
    DBState.db.keiClipboard = false
    await expect.poll(() => transfer('paste')).toBe(false)
    field.select()
    expect(transfer('copy')).toBe(false)
  })

  it('delivers host abort until the last provider stream ends', async () => {
    let provider!: (signal: AbortSignal) => Promise<Record<'first' | 'second' | 'failed', ReadableStream>>
    const aborted = vi.fn()
    const host = runGuestBridge(
      {
        listen: (fn: typeof provider) => {
          provider = fn
        },
        aborted,
      },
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
    const host = runGuestBridge(
      {
        nativeFetch: ({ signal }: RequestInit) => {
          signals.push(signal!)
          return new Response(signals.length === 1 ? 'done' : new ReadableStream())
        },
      },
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
