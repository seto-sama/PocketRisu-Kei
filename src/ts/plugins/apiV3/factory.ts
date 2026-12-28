import { isDebugEnabled } from 'src/ts/debug'
import { createEntityId } from 'src/ts/id'
import { createInputHandlers, type ClipboardTarget } from 'src/ts/gui/inputHandlers'
import { requestDialogCloseAction, requestEscapeAction } from 'src/ts/gui/escapeKey'
import { installMultiFingerTap } from 'src/ts/gui/multiFingerTap'
import { hotkeyMatches, type Hotkey, type KeyInput } from 'src/ts/defaulthotkeys'

type MsgType =
  | 'CONNECT_INPUT'
  | 'CALL_ROOT'
  | 'CALL_INSTANCE'
  | 'INVOKE_CALLBACK'
  | 'CALLBACK_RETURN'
  | 'RESPONSE'
  | 'RELEASE_INSTANCE'
  | 'ABORT_SIGNAL'
interface RpcMessage {
  type: MsgType
  reqId?: string
  id?: string
  method?: string
  args?: unknown[]
  result?: unknown
  error?: string
  abortId?: string
}
interface RemoteRef {
  __type: 'REMOTE_REF'
  id: string
}
interface CallbackRef {
  __type: 'CALLBACK_REF'
  id: string
}
interface AbortSignalRef {
  __type: 'ABORT_SIGNAL_REF'
  abortId: string
  aborted: boolean
  metadata?: Record<string, string>
}

const rpcAbortSignalMetadata = new WeakMap<AbortSignal, Record<string, string>>()

export function setRpcAbortSignalMetadata(signal: AbortSignal, key: string, value: string): void {
  rpcAbortSignalMetadata.set(signal, {
    ...(rpcAbortSignalMetadata.get(signal) ?? {}),
    [key]: value,
  })
}

export function getRpcAbortSignalMetadata(signal: AbortSignal | undefined, key: string): string | undefined {
  return signal ? rpcAbortSignalMetadata.get(signal)?.[key] : undefined
}

function errorMessage(error: unknown, fallback = 'Unknown error'): string {
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string' && error.message) {
    return error.message
  }
  return String(error || fallback)
}

function hasTag<T extends string>(value: unknown, tag: T): value is { __type: T } {
  return !!value && typeof value === 'object' && '__type' in value && value.__type === tag
}

function collectTransferables(
  obj: unknown,
  transferables: Transferable[] = [],
  seen = new WeakSet<object>(transferables),
): Transferable[] {
  if (!obj || typeof obj !== 'object' || seen.has(obj)) return transferables
  seen.add(obj)
  if (
    obj instanceof ArrayBuffer ||
    obj instanceof MessagePort ||
    (typeof ImageBitmap !== 'undefined' && obj instanceof ImageBitmap) ||
    (typeof WritableStream !== 'undefined' && obj instanceof WritableStream) ||
    (typeof TransformStream !== 'undefined' && obj instanceof TransformStream) ||
    (typeof OffscreenCanvas !== 'undefined' && obj instanceof OffscreenCanvas)
  ) {
    transferables.push(obj)
  } else if (ArrayBuffer.isView(obj) && obj.buffer instanceof ArrayBuffer) {
    collectTransferables(obj.buffer, transferables, seen)
  } else if (obj instanceof Map) {
    for (const [key, value] of obj) {
      collectTransferables(key, transferables, seen)
      collectTransferables(value, transferables, seen)
    }
  } else if (Array.isArray(obj) || obj instanceof Set) {
    for (const value of obj) collectTransferables(value, transferables, seen)
  } else if (obj.constructor === Object) {
    for (const value of Object.values(obj)) collectTransferables(value, transferables, seen)
  }
  return transferables
}

// Both stream helpers are injected into the guest via toString() and must be self-contained.
function replaceStreamsWithPorts(
  obj: unknown,
  release: () => void,
  cleanups: (() => void)[],
  active?: Set<() => void>,
) {
  let remaining = 0
  const ports: MessagePort[] = []
  if (!obj || typeof obj !== 'object') return { result: obj, ports }
  const replace = (val: unknown) => {
    if (!(val instanceof ReadableStream)) return val
    const reader = val.getReader()
    const ch = new MessageChannel()
    ports.push(ch.port2)
    remaining++
    let credits = 0
    let reading = false
    let finished = false
    const finish = () => {
      if (finished) return
      finished = true
      ch.port1.onmessage = null
      ch.port1.close()
      active?.delete(cleanup)
      if (--remaining === 0) release()
    }
    const cleanup = () => {
      if (finished) return
      reader.cancel().catch(() => {})
      finish()
    }
    active?.add(cleanup)
    cleanups.push(cleanup)
    const pump = async () => {
      if (reading || finished) return
      reading = true
      try {
        while (credits > 0 && !finished) {
          credits--
          const { done, value } = await reader.read()
          if (finished) return
          if (done) {
            ch.port1.postMessage({ done: true })
            finish()
            return
          }
          ch.port1.postMessage({ done: false, value })
        }
      } catch (e) {
        try {
          ch.port1.postMessage({ done: true, error: e instanceof Error ? e.message : String(e) })
        } catch {}
        finish()
      } finally {
        reading = false
      }
    }
    ch.port1.onmessage = (e: MessageEvent) => {
      if (e.data?.cancel) {
        cleanup()
      } else if (e.data?.pull) {
        credits++
        pump()
      }
    }
    return { __type: 'STREAM_PORT', portIndex: ports.length - 1 }
  }
  if (obj instanceof ReadableStream) return { result: replace(obj), ports }
  if (obj.constructor === Object) {
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(obj)) out[k] = replace(obj[k])
    return { result: ports.length ? out : obj, ports }
  }
  return { result: obj, ports }
}

function reconstructStreamsFromPorts(obj: unknown, ports: readonly MessagePort[], active?: Set<() => void>): unknown {
  if (!obj || typeof obj !== 'object' || ports.length === 0) return obj
  const reconstruct = (val: unknown) => {
    const { __type, portIndex } = (val ?? {}) as { __type?: unknown; portIndex?: unknown }
    if (__type !== 'STREAM_PORT' || typeof portIndex !== 'number') return val
    const port = ports[portIndex]
    if (!port) throw new Error('Stream port at index ' + portIndex + ' not received')
    let terminate: () => void
    const close = () => {
      port.onmessage = null
      port.close()
      active?.delete(terminate)
    }
    return new ReadableStream({
      start(controller) {
        port.onmessage = (e: MessageEvent) => {
          if (!e.data.done) {
            controller.enqueue(e.data.value)
            return
          }
          if ('error' in e.data) controller.error(new Error(e.data.error))
          else controller.close()
          close()
        }
        terminate = () => {
          controller.error(new Error('Sandbox terminated'))
          close()
        }
        active?.add(terminate)
      },
      pull() {
        port.postMessage({ pull: true })
      },
      cancel() {
        port.postMessage({ cancel: true })
        close()
      },
    })
  }
  if ('__type' in obj && obj.__type === 'STREAM_PORT') return reconstruct(obj)
  return Object.fromEntries(Object.entries(obj).map(([key, val]) => [key, reconstruct(val)]))
}

export type PluginInput = { copy: string } | { paste: string } | { input: KeyInput | number }
export interface PluginBindings {
  enabled: boolean
  hasText: boolean
  hotkeys: Hotkey[]
  taps: Record<number, string>
}

// Only the input listeners keep this port after plugin startup.
function installPluginInput(
  port: MessagePort,
  handlers: ReturnType<typeof createInputHandlers>,
  escape: typeof requestEscapeAction,
  close: () => void,
) {
  const post = port.postMessage.bind(port)
  let bindings: PluginBindings = { enabled: false, hasText: false, hotkeys: [], taps: {} }
  let forwardingEscape = false
  port.onmessage = event => {
    if (event.data === 'escape') {
      forwardingEscape = true
      escape()
      forwardingEscape = false
      return
    }
    bindings = event.data
  }
  // Let plugin dialogs and later window listeners consume Escape first.
  window.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.isComposing || event.repeat || (!event.isTrusted && !forwardingEscape)) return
    setTimeout(() => {
      if (!event.defaultPrevented) close()
    })
  })
  function request(message: PluginInput, apply: ClipboardTarget = null) {
    if (!apply) return post(message)
    const { port1, port2 } = new MessageChannel()
    port1.onmessage = event => {
      port1.close()
      apply(event.data)
    }
    post(message, [port2])
  }

  handlers.installInputHandlers({
    capture: true,
    clipboardEnabled: () => bindings.enabled,
    copy: copy => request({ copy }),
    paste: paste => (bindings.hasText ? new Promise(resolve => request({ paste }, resolve)) : null),
    hotkeys: () => bindings.hotkeys,
    tap: fingers => bindings.taps[fingers],
    run(_action, target, input) {
      const apply = handlers.captureClipboardTarget(handlers.editableFieldFor(target))
      if (typeof input === 'number') {
        // Multi-touch doesn't focus the frame with a click.
        window.focus()
        request({ input }, apply)
      } else {
        const { key, ctrlKey, altKey, shiftKey, metaKey } = input
        request({ input: { key, ctrlKey, altKey, shiftKey, metaKey } }, apply)
      }
      return true
    },
  })
}

const GUEST_BRIDGE_SCRIPT = `
await (async function() {
    const collectTransferables = ${collectTransferables.toString()};
    const pendingRequests = new Map();
    const callbackRegistry = new Map();
    const callbackIdByFunction = new WeakMap();
    const proxyRefRegistry = new WeakMap();
    // Release the host instance when its guest proxy is collected.
    const releaseOnCollect = typeof FinalizationRegistry === 'function'
        ? new FinalizationRegistry(id => send({ type: 'RELEASE_INSTANCE', id }))
        : null;
    const abortControllers = new Map();
    const abortSignalMetadata = new WeakMap();

    function serializeArg(arg) {
        if (typeof arg === 'function') {
            const existingId = callbackIdByFunction.get(arg);
            if (existingId) {
                return { __type: 'CALLBACK_REF', id: existingId };
            }
            const id = 'cb_' + Math.random().toString(36).substring(2);
            callbackRegistry.set(id, arg);
            callbackIdByFunction.set(arg, id);
            return { __type: 'CALLBACK_REF', id: id };
        }
        if (arg && typeof arg === 'object') {
            const refId = proxyRefRegistry.get(arg);
            if (refId) {
                return { __type: 'REMOTE_REF', id: refId };
            }
            if (arg.constructor === Object) {
                let out = null;
                for (const [key, val] of Object.entries(arg)) {
                    if (val instanceof AbortSignal) {
                        if (!out) out = { ...arg };
                        const abortId = 'abort_' + Math.random().toString(36).substring(2);

                        if (!val.aborted) {
                            val.addEventListener('abort', () => {
                                send({ type: 'ABORT_SIGNAL', abortId });
                            }, { once: true });
                        }

                        out[key] = {
                            __type: 'ABORT_SIGNAL_REF',
                            abortId,
                            aborted: val.aborted,
                            metadata: abortSignalMetadata.get(val)
                        };
                    }
                }
                if (out) return out;
            }
        }
        return arg;
    }

    function deserializeResult(val) {
        if (val && typeof val === 'object' && val.__type === 'REMOTE_REF') {
            const proxy = new Proxy({}, {
                get: (target, prop) => {
                    if (prop === 'then') return undefined;
                    if (prop === 'release') {
                        return () => {
                            releaseOnCollect?.unregister(proxy);
                            send({ type: 'RELEASE_INSTANCE', id: val.id });
                        };
                    }
                    return (...args) => sendRequest('CALL_INSTANCE', {
                        // Extracted methods must keep their proxy alive until called.
                        id: proxyRefRegistry.get(proxy),
                        method: prop,
                        args: args
                    });
                }
            });
            proxyRefRegistry.set(proxy, val.id);
            releaseOnCollect?.register(proxy, val.id, proxy);
            return proxy;
        }
        if (val && typeof val === 'object' && val.__type === 'CALLBACK_STREAMS') {
            const specialType = val.__specialType;
            if (specialType === 'Response') {
                return new Response(val.value, val.init);
            }
            return val.value;
        }
        return val;
    }

    const replaceStreamsWithPorts = ${replaceStreamsWithPorts.toString()};

    const reconstructStreamsFromPorts = ${reconstructStreamsFromPorts.toString()};

    function send(payload, transferables = []) {
        window.parent.postMessage(payload, '*', transferables);
    }

    function sendRequest(type, payload) {
        return new Promise((resolve, reject) => {
            const reqId = Math.random().toString(36).substring(7);
            pendingRequests.set(reqId, { resolve, reject });

            if (payload.args) {
                payload.args = payload.args.map(serializeArg);
            }

            const message = { type: type, reqId: reqId, ...payload };
            const transferables = collectTransferables(message);
            send(message, transferables);
        });
    }

    window.addEventListener('message', async (event) => {
        if (event.source !== window.parent) return;
        const data = event.data;
        if (!data) return;

        if (data.type === 'RESPONSE' && data.reqId) {
            const req = pendingRequests.get(data.reqId);
            if (req) {
                if (data.error) req.reject(new Error(data.error));
                else {
                    try {
                        req.resolve(deserializeResult(reconstructStreamsFromPorts(data.result, event.ports)));
                    } catch (e) {
                        req.reject(e);
                    }
                }
                pendingRequests.delete(data.reqId);
            }
        }

        else if (data.type === 'EXECUTE_CODE' && data.reqId) {
            const response = { type: 'EXEC_RESULT', reqId: data.reqId };
            try {
                const result = await eval('(async () => {' + data.code + '})()');
                response.result = result;
            } catch (e) {
                response.error = e.message || String(e);
            }
            send(response);
        }

        else if (data.type === 'ABORT_SIGNAL' && data.abortId) {
            const controller = abortControllers.get(data.abortId);
            if (controller) {
                controller.abort();
                abortControllers.delete(data.abortId);
            }
        }

        else if (data.type === 'INVOKE_CALLBACK' && data.id) {
            const fn = callbackRegistry.get(data.id);
            const response = { type: 'CALLBACK_RETURN', reqId: data.reqId };
            const usedAbortIds = [];
            let transferables = [];
            const streamCleanups = [];
            const release = () => {
                for (const id of usedAbortIds) abortControllers.delete(id);
            };

            try {
                if (!fn) throw new Error("Callback not found or released");
                const deserializedArgs = (data.args || []).map(function(a) {
                    if (a && typeof a === 'object' && a.__type === 'ABORT_SIGNAL_REF') {
                        const controller = new AbortController();
                        abortControllers.set(a.abortId, controller);
                        usedAbortIds.push(a.abortId);
                        if (a.aborted) { controller.abort(); }
                        if (a.metadata) { abortSignalMetadata.set(controller.signal, a.metadata); }
                        return controller.signal;
                    }
                    return deserializeResult(a);
                });
                const result = await fn(...deserializedArgs);
                response.result = result;
                const { result: streamResult, ports: streamPorts } = replaceStreamsWithPorts(response.result, release, streamCleanups);
                response.result = streamResult;
                transferables = collectTransferables(response, streamPorts);
            } catch (e) {
                for (const cleanup of streamCleanups) cleanup();
                delete response.result;
                response.error = (e && e.message) || String(e || "Guest callback error");
            } finally {
                if (!streamCleanups.length) release();
            }
            try {
                send(response, transferables);
            } catch (e) {
                for (const cleanup of streamCleanups) cleanup();
                try {
                    send({
                        type: 'CALLBACK_RETURN',
                        reqId: data.reqId,
                        error: 'Failed to post message to parent: ' + ((e && e.message) || String(e || "Unknown error"))
                    });
                } catch(_) {}
            }
        }
    });

    const propertyCache = new Map();

    window.risuai = new Proxy(Object.create(null), {
        get: (target, prop) => {
            if (propertyCache.has(prop)) {
                return propertyCache.get(prop);
            }
            if (!methods.has(prop)) return undefined;
            return (...args) => sendRequest('CALL_ROOT', { method: prop, args: args });
        }
    });
    window.Risuai = window.risuai;

    try {
        if (hasInput) {
            const { port1, port2 } = new MessageChannel();
            const handlers = (${createInputHandlers.toString()})(${hotkeyMatches.toString()}, ${installMultiFingerTap.toString()});
            (${installPluginInput.toString()})(port1, handlers, ${requestEscapeAction.toString()}, () => {
                if (!(${requestDialogCloseAction.toString()})(document, 'frame')) window.risuai.hideContainer();
            });
            send({ type: 'CONNECT_INPUT' }, [port2]);
        }
        const propsToInit = await window.risuai._getPropertiesForInitialization();
        ${isDebugEnabled() ? "console.debug('Initializing risuai properties:', propsToInit.list);" : ''}
        for (let i = 0; i < propsToInit.list.length; i++) {
            const key = propsToInit.list[i];
            const value = propsToInit[key];
            propertyCache.set(key, value);
        }

        const aliases = await window.risuai._getAliases();
        const aliasKeys = Object.keys(aliases);
        for (let i = 0; i < aliasKeys.length; i++) {
            const aliasKey = aliasKeys[i];
            const childrens = Object.keys(aliases[aliasKey]);
            const aliasObj = {};
            for (let j = 0; j < childrens.length; j++) {
                const childKey = childrens[j];
                aliasObj[childKey] = risuai[aliases[aliasKey][childKey]];
            }
            propertyCache.set(aliasKey, aliasObj);
        }

        propertyCache.set('unwarpSafeArray', async (safeArray) => {
            const length = await safeArray.length();
            const result = [];
            for (let i = 0; i < length; i++) {
                const item = await safeArray.at(i);
                result.push(item);
            }
            return result;
        });
    } catch (e) {
        console.error('Failed to initialize risuai properties:', e);
    }

    Object.freeze(window.postMessage);
})();
`

// Callbacks may be fire-and-forget, so mark rejection handled before returning it.
function quietSandboxTerminated(): Promise<never> {
  const failed = Promise.reject(new Error('Sandbox terminated'))
  failed.catch(() => {})
  return failed
}

// Both sequences change where the HTML parser ends the script. These escapes keep strings and regexes equal.
function escapeInlineScript(code: string): string {
  return code.replace(/<\/(?=script)/gi, '<\\/').replace(/<!--/g, '<!-\\x2d')
}

export class SandboxHost {
  private iframe: HTMLIFrameElement
  private apiFactory: Record<string, unknown>
  private nonce = createEntityId()
  private csp: string
  private instanceRegistry = new Map<string, object>()
  private abortControllers = new Map<string, AbortController>()
  private messageHandlerRef: ((event: MessageEvent) => void) | null = null
  private callbackWrapperCache = new Map<string, (...args: unknown[]) => Promise<unknown>>()
  private pendingCallbacks = new Map<
    string,
    { resolve: (value: unknown) => void; reject: (reason: unknown) => void; call?: Promise<unknown> }
  >()
  private terminated = false

  // Close bridged streams on termination so peers do not wait for an iframe that is gone.
  private activeStreamCleanups = new Set<() => void>()
  constructor(apiFactory: Record<string, unknown>) {
    this.apiFactory = apiFactory
    const appOrigin = new URL(window.location.href).origin
    const resourceOrigin = appOrigin === 'null' ? '' : `${appOrigin}/assets/ `
    this.csp = `connect-src 'none'; script-src 'nonce-${this.nonce}' 'wasm-unsafe-eval'; frame-src 'none'; object-src 'none'; style-src ${resourceOrigin}https://fonts.googleapis.com 'unsafe-inline'; default-src 'none'; img-src ${resourceOrigin}data: blob:; font-src * data: blob:; media-src ${resourceOrigin}data: blob:; form-action 'none'; base-uri 'none';`
  }
  public executeInIframe(code: string): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const reqId = 'exec_' + Math.random().toString(36).substring(2)
      const handler = (event: MessageEvent) => {
        if (event.source !== this.iframe.contentWindow) return
        const data = event.data
        if (data.type === 'EXEC_RESULT' && data.reqId === reqId) {
          window.removeEventListener('message', handler)
          if (data.error) {
            reject(new Error(data.error))
          } else {
            resolve(data.result)
          }
        }
      }
      window.addEventListener('message', handler)
      this.iframe.contentWindow?.postMessage(
        {
          type: 'EXECUTE_CODE',
          reqId,
          code,
        },
        '*',
      )
    })
  }
  private serialize(val: unknown) {
    if (
      val &&
      (typeof val === 'object' || typeof val === 'function') &&
      '__classType' in val &&
      val.__classType === 'REMOTE_REQUIRED'
    ) {
      const id = 'ref_' + Math.random().toString(36).substring(2)
      this.instanceRegistry.set(id, val)
      return { __type: 'REMOTE_REF', id } as RemoteRef
    }
    if (val instanceof Response) {
      return {
        __type: 'CALLBACK_STREAMS',
        __specialType: 'Response',
        value: val.body,
        init: { status: val.status, statusText: val.statusText, headers: Array.from(val.headers.entries()) },
      }
    }
    if (val instanceof WritableStream || val instanceof TransformStream) {
      return { __type: 'CALLBACK_STREAMS', __specialType: 'none', value: val }
    }
    return val
  }
  private deserializeArgs(args: unknown[], usedAbortIds?: string[]) {
    return args.map(arg => {
      if (hasTag(arg, 'CALLBACK_REF')) {
        const cbRef = arg as CallbackRef
        const cached = this.callbackWrapperCache.get(cbRef.id)
        if (cached) return cached
        const wrapper = (...innerArgs: unknown[]) => {
          if (this.terminated) return quietSandboxTerminated()
          const reqId = 'cb_req_' + Math.random().toString(36).substring(2)
          const call = new Promise((resolve, reject) => {
            this.pendingCallbacks.set(reqId, { resolve, reject })

            // Explicit signal references let aborts cross the iframe boundary.
            const sanitizedArgs = innerArgs.map(arg => {
              if (arg instanceof AbortSignal) {
                const abortId = 'abort_' + Math.random().toString(36).substring(2)
                const ref: AbortSignalRef = {
                  __type: 'ABORT_SIGNAL_REF',
                  abortId,
                  aborted: arg.aborted,
                  metadata: rpcAbortSignalMetadata.get(arg),
                }
                if (!arg.aborted) {
                  arg.addEventListener(
                    'abort',
                    () => {
                      try {
                        this.iframe.contentWindow?.postMessage(
                          {
                            type: 'ABORT_SIGNAL',
                            abortId,
                          } as RpcMessage,
                          '*',
                        )
                      } catch {}
                    },
                    { once: true },
                  )
                }
                return ref
              }
              return this.serialize(arg)
            })
            const message = {
              type: 'INVOKE_CALLBACK',
              id: cbRef.id,
              reqId,
              args: sanitizedArgs,
            }
            const transferables = collectTransferables(message)
            this.iframe.contentWindow?.postMessage(message, '*', transferables)
          })
          const pending = this.pendingCallbacks.get(reqId)
          if (pending) pending.call = call
          return call
        }
        this.callbackWrapperCache.set(cbRef.id, wrapper)
        return wrapper
      }
      if (hasTag(arg, 'REMOTE_REF')) {
        const remoteRef = arg as RemoteRef
        const instance = this.instanceRegistry.get(remoteRef.id)
        if (instance) return instance
      }
      if (arg && typeof arg === 'object' && arg.constructor === Object) {
        let out: Record<string, unknown> = null
        for (const [key, val] of Object.entries(arg as Record<string, unknown>)) {
          if (hasTag(val, 'ABORT_SIGNAL_REF')) {
            if (!out) out = { ...arg }
            const abortRef = val as AbortSignalRef,
              controller = new AbortController()
            if (abortRef.aborted) controller.abort()
            else this.abortControllers.set(abortRef.abortId, controller)
            usedAbortIds?.push(abortRef.abortId)
            out[key] = controller.signal
            if (abortRef.metadata) rpcAbortSignalMetadata.set(controller.signal, abortRef.metadata)
          }
        }
        if (out) return out
      }
      return arg
    })
  }
  private closeActiveStreams() {
    for (const cleanup of [...this.activeStreamCleanups]) {
      try {
        cleanup()
      } catch {}
    }
    this.activeStreamCleanups.clear()
  }
  public run(container: HTMLElement | HTMLIFrameElement, userCode: string, connectInput?: (port: MessagePort) => void) {
    if (container instanceof HTMLIFrameElement) {
      this.iframe = container
    } else {
      this.iframe = document.createElement('iframe')
      container.appendChild(this.iframe)
    }
    this.iframe.style.width = '100%'
    this.iframe.style.height = '100%'
    this.iframe.style.border = 'none'
    this.iframe.style.backgroundColor = 'transparent'
    this.iframe.setAttribute('allowTransparency', 'true')
    this.iframe.sandbox.add('allow-scripts')
    this.iframe.sandbox.add('allow-modals')
    this.iframe.sandbox.add('allow-downloads')
    this.iframe.setAttribute('allow', 'screen-wake-lock')
    this.iframe.setAttribute('csp', this.csp)
    const messageHandler = async (event: MessageEvent) => {
      if (event.source !== this.iframe.contentWindow) return
      const data = event.data as RpcMessage
      if (data.type === 'CONNECT_INPUT' && connectInput && event.ports[0]) {
        connectInput(event.ports[0])
        connectInput = undefined
        return
      }
      if (data.type === 'CALLBACK_RETURN') {
        const req = this.pendingCallbacks.get(data.reqId!)
        if (req) {
          if (data.error) req.reject(new Error(data.error))
          else {
            try {
              req.resolve(reconstructStreamsFromPorts(data.result, event.ports, this.activeStreamCleanups))
            } catch (e) {
              req.reject(e)
            }
          }
          this.pendingCallbacks.delete(data.reqId!)
        }
        return
      }
      if (data.type === 'ABORT_SIGNAL') {
        const controller = this.abortControllers.get(data.abortId!)
        if (controller) {
          controller.abort()
          this.abortControllers.delete(data.abortId!)
        }
        return
      }
      if (data.type === 'RELEASE_INSTANCE') {
        this.instanceRegistry.delete(data.id!)
        return
      }
      if (data.type === 'CALL_ROOT' || data.type === 'CALL_INSTANCE') {
        const response: RpcMessage = { type: 'RESPONSE', reqId: data.reqId }
        const usedAbortIds: string[] = []
        let transferables: Transferable[] = []
        const streamCleanups: (() => void)[] = []
        const release = () => {
          for (const id of usedAbortIds) this.abortControllers.delete(id)
        }
        try {
          const args = this.deserializeArgs(data.args || [], usedAbortIds)
          let result: unknown
          if (data.type === 'CALL_ROOT') {
            const fn = this.apiFactory[data.method!]
            if (!Object.hasOwn(this.apiFactory, data.method!) || typeof fn !== 'function') {
              throw new Error(`API method ${data.method} not found`)
            }
            result = await fn(...args)
          } else {
            const instance = this.instanceRegistry.get(data.id!)
            if (!instance) throw new Error('Instance not found or released')
            const method: unknown = instance[data.method!]
            if (typeof method !== 'function') throw new Error(`Method ${data.method} missing on instance`)
            result = await Reflect.apply(method, instance, args)
          }
          response.result = this.serialize(result)
          const { result: streamResult, ports: streamPorts } = replaceStreamsWithPorts(
            response.result,
            release,
            streamCleanups,
            this.activeStreamCleanups,
          )
          response.result = streamResult
          transferables = collectTransferables(response, streamPorts)
        } catch (err) {
          for (const cleanup of streamCleanups) cleanup()
          delete response.result
          response.error = errorMessage(err, 'Host execution error')
        } finally {
          if (!streamCleanups.length) release()
        }
        if (isDebugEnabled()) {
          console.debug('Original request:', data)
          console.debug('Original response:', response, transferables)
        }
        try {
          this.iframe.contentWindow?.postMessage(response, '*', transferables)
        } catch (error) {
          for (const cleanup of streamCleanups) cleanup()
          try {
            this.iframe.contentWindow?.postMessage(
              {
                type: 'RESPONSE',
                reqId: data.reqId,
                error: 'Failed to post message to iframe: ' + errorMessage(error),
              },
              '*',
            )
          } catch {}
          console.error('Failed to post message to iframe:', error)
        }
      }
    }
    this.messageHandlerRef = messageHandler
    window.addEventListener('message', this.messageHandlerRef)
    const methods = Object.keys(this.apiFactory).filter(key => typeof this.apiFactory[key] === 'function')
    const html = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="UTF-8">
        <meta http-equiv="Content-Security-Policy" content="${this.csp}" id="csp-meta">
      </head>
      <body>
        <style>
            body {
                background-color: transparent;
            }
        </style>
        <script nonce="${this.nonce}">
            document.querySelector('meta#csp-meta')?.remove();
            (async () => {
                const hasInput = ${!!connectInput};
                const methods = new Set(${JSON.stringify(methods).replace(/</g, '\\u003c')});
                ${GUEST_BRIDGE_SCRIPT}
                    
                (async () => {
                    ${escapeInlineScript(userCode)}
                })()
            })();
        </script>
      </body>
      </html>
    `
    this.iframe.srcdoc = html
    return () => {
      this.terminate()
    }
  }
  public terminate() {
    this.terminated = true
    if (this.messageHandlerRef) {
      window.removeEventListener('message', this.messageHandlerRef)
      this.messageHandlerRef = null
    }
    if (this.iframe) this.iframe.remove()
    this.closeActiveStreams()
    this.instanceRegistry.clear()
    // Unawaited listener callbacks still need their termination rejection handled.
    for (const pending of this.pendingCallbacks.values()) {
      pending.call?.catch(() => {})
      pending.reject(new Error('Sandbox terminated'))
    }
    this.pendingCallbacks.clear()
    this.abortControllers.clear()
    this.callbackWrapperCache.clear()
  }
}
