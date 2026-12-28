import { createSerialQueue } from '../../util/serialQueue'
import { isDebugEnabled } from 'src/ts/debug'
import { handlePluginInstallViaPlugin, type RisuPlugin } from '../plugins.svelte'
import { allowedDbKeys, createPluginApis, saveWrittenCharacters } from '../pluginApi.svelte'
import { omitPartialKeys, parseDatabasePatch, parseFieldFilter } from '../databaseFieldAccess'
import {
  pluginProviderRequestContextKey,
  pluginRuntime,
  type PluginProviderRequestContext,
  type PluginProviderFunction,
} from '../pluginRuntime'
import {
  getRpcAbortSignalMetadata,
  SandboxHost,
  setRpcAbortSignalMetadata,
  type PluginBindings,
  type PluginInput,
} from './factory'
import { getCurrentCharacter, getDatabase, type character } from 'src/ts/storage/database.svelte'
import { migrateDatabaseTriggers } from 'src/ts/process/triggerDeprecatedV2Migration'
import { logRemovedTriggerCode } from 'src/ts/triggerCodeLog'
import { ensureMessageId } from 'src/ts/storage/messageIdentity'
import { getCurrentImageGenerationPreset } from 'src/ts/imageGeneration/presets'
import { getChatPage, initializeChatSelection, withChatSelection } from 'src/ts/storage/chatSelection.svelte'
import { getChatFromIndex, setChatToIndex } from './chatAccess.svelte'
import { SafeLocalPluginStorage, tagWhitelist } from '../pluginSafeClass'
import { recordOwner, removeOwner, clearOwners } from '../pluginStorageMeta'
import DOMPurify from 'dompurify'
import {
  additionalChatMenu,
  additionalFloatingActionButtons,
  additionalHamburgerMenu,
  additionalSettingsMenu,
  bodyIntercepterStore,
  chatPanelStore,
  DBState,
  type MenuDef,
  overlayState,
  openCommandPalette,
  selIdState,
} from 'src/ts/stores.svelte'
import {
  addKeiClipboardText,
  keiClipboard,
  keiClipboardEnabled,
  resolveKeiClipboardPaste,
} from 'src/ts/clipboard/keiClipboard.svelte'
import { fingerTapActions, hotkeyMatches } from 'src/ts/defaulthotkeys'
import { paletteScope } from 'src/ts/hotkey'
import { pluginElements, pluginFrames } from './dismiss'
import {
  automaticPluginSidebarMenuKey,
  pluginSidebarMenuKey,
  rememberPluginMenuItem,
  removeSidebarMenuKeys,
} from 'src/ts/sidebarMenuOrder'
import { createEntityId, ensureDatabaseIds, ensureUniqueEntityIds } from 'src/ts/id'
import { normalizeCharacterChats } from 'src/ts/storage/chatNormalization'
import { sleep } from 'src/ts/util'
import { alertConfirm, alertError, alertNormal, alertNormalWait, doingAlert, notifyInfo } from 'src/ts/alert.svelte'
import { language } from 'src/lang'
import { checkCharOrder } from 'src/ts/globalApi.svelte'
import { getFetchLogs } from 'src/ts/requestLogStore'
import {
  changeColorScheme,
  normalizeColorScheme,
  updateColorScheme,
  updateTextThemeAndCSS,
  withLegacyColorSchemeAliases,
  type ColorScheme,
  type LegacyColorScheme,
} from 'src/ts/gui/colorscheme'
import { normalizeTextTheme, type TextThemeColors } from 'src/ts/gui/textTheme'
import { overlayLayerMinimum } from 'src/ts/gui/overlayStack'
import { suspendPopovers } from 'src/ts/gui/nativePopovers'
import { registerMCPModule, unregisterMCPModule } from 'src/ts/process/mcp/pluginmcp'
import { getLLMCache, searchLLMCache } from 'src/ts/translator/translationCache'
import { risuChatParser } from 'src/ts/parser/cbsParser'
import type { CbsConditions } from 'src/ts/parser/cbsCore'
import { sha256Hex } from 'src/ts/hash'
import { LLMFlags, LLMFormat, LLMProvider, LLMTokenizer, type LLMModel } from 'src/ts/model/types'
import { DEFAULT_PLUGIN_PARAMETERS, PLUGIN_MODEL_ID_PREFIX } from 'src/ts/preset/pluginModels'
import { readPersistentJson, writePersistentJson } from 'src/ts/storage/persistentKv'
import { sendChat as processSendChat, chatProcessState, type OpenAIChat } from 'src/ts/process/index.svelte'
import { processScriptFull } from 'src/ts/process/scripts'
import type { ModelModeExtended } from 'src/ts/process/request/shared'
import { requestChatDataMain } from 'src/ts/process/request/request'
import { retireEmotionMode } from 'src/ts/process/luaLlmCore'
import { resolveChatModelBinding } from 'src/ts/process/request/modelPresetBinding'
import { getModuleLorebooks } from 'src/ts/process/modules'
import {
  registerTTSPreprocessor,
  unregisterTTSPreprocessor,
  registerTTSPostprocessor,
  unregisterTTSPostprocessor,
} from 'src/ts/process/ttsHooks'
import { classifyPluginProviderFetch } from './providerFetchClassification'
import { authorizePluginRequest, redactFetchLogUrl } from './pluginNetworkPolicy'
import { resolveProviderRequestContext, withProviderRequestContext } from './providerRequestContext'
import type { FetchNativeArgs } from 'src/ts/network/nativeFetch'
import { readGlobalFetchResponse } from 'src/ts/network/fetchResult'
import { EPHEMERAL_SERVER_LLM_EXECUTION, type LLMExecutionPolicy } from 'src/ts/network/transportTypes'
import { getInlayAsset, writeInlayImage } from 'src/ts/process/files/inlays'
import { HypaProcesser } from 'src/ts/process/memory/hypamemory'
import { getInlayMeta } from 'src/ts/process/files/inlayMeta'
import { v3ProviderModels } from './providerModels.svelte'
import { PluginPermissionDialogQueue, type PluginPermissionDesc } from './pluginPermissionState'

// RPC serializes data: nested APIs use aliases and constants use initialization props.
// Only top-level callbacks and REMOTE_REQUIRED instances are supported; neither can nest in arrays or objects.

type ChannelListener = (message: unknown, metadata: { sender: string; channel: string }) => void
const pluginChannels = new Map<string, Map<string, ChannelListener>>()

function debugPlugin(name: string, message: string) {
  if (isDebugEnabled()) console.debug(`[RisuAI Plugin: ${name}] ${message}`)
}

function prepareDatabaseWrite(db: Record<string, unknown>): Record<string, unknown> {
  const prepared = omitPartialKeys(db)
  for (const field of ['modules', 'personas']) {
    if (!Object.hasOwn(prepared, field)) continue
    const items = $state.snapshot(prepared[field])
    ensureUniqueEntityIds(items)
    prepared[field] = items
  }
  return prepared
}

const pluginEventListeners = new Map<
  string,
  {
    owner: SafeElement
    eventTarget: EventTarget
    type: string
    listener: EventListener
    options: AddEventListenerOptions
  }
>()

function removePluginEventListener(id: string, owner?: SafeElement) {
  const entry = pluginEventListeners.get(id)
  if (!entry || (owner && entry.owner !== owner)) return
  entry.eventTarget.removeEventListener(entry.type, entry.listener, entry.options)
  pluginEventListeners.delete(id)
}

// Keyboard events are delayed below to reduce their fingerprinting value.
const immediateEventTypes = new Set([
  'click',
  'dblclick',
  'contextmenu',
  'mousedown',
  'mouseup',
  'mousemove',
  'mouseover',
  'mouseleave',
  'pointercancel',
  'pointerdown',
  'pointerenter',
  'pointerleave',
  'pointermove',
  'pointerout',
  'pointerover',
  'pointerup',
  'scroll',
  'scrollend',
])
const delayedEventTypes = new Set(['keydown', 'keyup', 'keypress'])

function trimEvent(event: Event) {
  const { type } = event
  if (event instanceof MouseEvent) {
    const { clientX, clientY, button, buttons, altKey, ctrlKey, shiftKey, metaKey } = event
    return { type, clientX, clientY, button, buttons, altKey, ctrlKey, shiftKey, metaKey }
  }
  if (event instanceof KeyboardEvent) {
    const { key, code, repeat, altKey, ctrlKey, shiftKey, metaKey } = event
    return { type, key, code, repeat, altKey, ctrlKey, shiftKey, metaKey }
  }
  return { type }
}

function safeElements(nodes: NodeList, pluginName: string) {
  const elements = new SafeClassArray<SafeElement>()
  for (const node of nodes) {
    if (node instanceof HTMLElement) elements.push(new SafeElement(node, pluginName))
  }
  return elements
}

class SafeElement {
  #element: HTMLElement
  #eventTarget: EventTarget
  readonly pluginName: string
  readonly __classType = 'REMOTE_REQUIRED' as const
  constructor(element: HTMLElement, pluginName: string, eventTarget: EventTarget = element) {
    if (element.getAttribute('freezed')) throw new Error('This element cannot be accessed by SafeELement')
    this.#element = element
    this.#eventTarget = eventTarget
    this.pluginName = pluginName
  }
  appendChild(child: SafeElement) {
    this.#element.appendChild(child.#element)
  }
  removeChild(child: SafeElement) {
    this.#element.removeChild(child.#element)
  }
  replaceChild(newChild: SafeElement, oldChild: SafeElement) {
    this.#element.replaceChild(newChild.#element, oldChild.#element)
  }
  replaceWith(newElement: SafeElement) {
    this.#element.replaceWith(newElement.#element)
  }
  cloneNode(deep = false): SafeElement {
    return new SafeElement(this.#element.cloneNode(deep) as HTMLElement, this.pluginName)
  }
  prepend(child: SafeElement) {
    this.#element.prepend(child.#element)
  }
  remove() {
    this.#element.remove()
  }
  innerText() {
    return this.#element.innerText
  }
  textContent() {
    return this.#element.textContent
  }
  setTextContent(value: string) {
    this.#element.textContent = value
  }
  setInnerText(value: string) {
    this.#element.innerText = value
  }
  setAttribute(name: string, value: string) {
    if (!name.startsWith('x-')) {
      throw new Error(
        "Can only set attributes starting with 'x-' for security reasons." +
          ' for other attributes, use dedicated methods.',
      )
    }
    this.#element.setAttribute(name, value)
  }
  getAttribute(name: string) {
    if (!name.startsWith('x-')) {
      throw new Error(
        "Can only get attributes starting with 'x-' for security reasons." +
          ' for other attributes, use dedicated methods.',
      )
    }
    return this.#element.getAttribute(name)
  }
  setStyle(property: string, value: string) {
    this.#element.style[property] = value
  }
  getStyle(property: string): string {
    return this.#element.style[property]
  }
  getStyleAttribute() {
    return this.#element.getAttribute('style') || ''
  }
  setStyleAttribute(value: string) {
    this.#element.setAttribute('style', value)
  }
  addClass(className: string) {
    this.#element.classList.add(className)
  }
  removeClass(className: string) {
    this.#element.classList.remove(className)
  }
  setClassName(className: string) {
    this.#element.className = className
  }
  getClassName() {
    return this.#element.className
  }
  hasClass(className: string) {
    return this.#element.classList.contains(className)
  }
  focus() {
    this.#element.focus()
  }
  getChildren() {
    return safeElements(this.#element.childNodes, this.pluginName)
  }
  getParent(): SafeElement | null {
    const parent = this.#element.parentElement
    return parent ? new SafeElement(parent, this.pluginName) : null
  }
  getInnerHTML() {
    return this.#element.innerHTML
  }
  getOuterHTML() {
    return this.#element.outerHTML
  }
  clientHeight() {
    return this.#element.clientHeight
  }
  clientWidth() {
    return this.#element.clientWidth
  }
  clientTop() {
    return this.#element.clientTop
  }
  clientLeft() {
    return this.#element.clientLeft
  }
  nodeName() {
    return this.#element.nodeName
  }
  nodeType() {
    return this.#element.nodeType
  }
  querySelectorAll(selector: string) {
    return safeElements(this.#element.querySelectorAll(selector), this.pluginName)
  }
  querySelector(selector: string): SafeElement | null {
    const element = this.#element.querySelector(selector)
    return element instanceof HTMLElement ? new SafeElement(element, this.pluginName) : null
  }
  getElementById(id: string) {
    return this.querySelector('#' + id)
  }
  getElementsByClassName(className: string) {
    return this.querySelectorAll('.' + className)
  }
  getClientRects() {
    return this.#element.getClientRects()
  }
  getBoundingClientRect() {
    return this.#element.getBoundingClientRect()
  }
  setInnerHTML(value: string) {
    this.#element.innerHTML = DOMPurify.sanitize(value)
  }
  setOuterHTML(value: string) {
    this.#element.outerHTML = DOMPurify.sanitize(value)
  }
  scrollIntoView(options?: boolean | ScrollIntoViewOptions) {
    this.#element.scrollIntoView(options)
  }
  async addEventListener(
    type: string,
    listener: (event: ReturnType<typeof trimEvent>) => void,
    options?: boolean | AddEventListenerOptions,
  ) {
    const delayed = delayedEventTypes.has(type)
    if (!delayed && !immediateEventTypes.has(type)) {
      throw new Error(`Event listener of type '${type}' is not allowed for security reasons.`)
    }
    const realOptions = typeof options === 'boolean' ? { capture: options } : options || {}
    const id = createEntityId()
    const modifiedListener = (event: Event) => {
      if (!delayed) {
        listener(trimEvent(event))
        return
      }
      let delay = 0
      try {
        delay = (crypto.getRandomValues(new Uint32Array(1))[0] / 100) % 100
      } catch {}
      setTimeout(() => {
        if (pluginEventListeners.has(id)) listener(trimEvent(event))
      }, delay)
    }
    pluginEventListeners.set(id, {
      owner: this,
      eventTarget: this.#eventTarget,
      type,
      listener: modifiedListener,
      options: realOptions,
    })
    this.#eventTarget.addEventListener(type, modifiedListener, realOptions)
    return id
  }
  removeEventListener(_type: string, id: string, _options?: boolean | EventListenerOptions) {
    // Listener IDs determine removal; type/options remain for API compatibility.
    removePluginEventListener(id, this)
  }
  matches(selector: string) {
    return this.#element.matches(selector)
  }
}

class SafeDocument extends SafeElement {
  constructor(document: Document, pluginName: string) {
    super(document.documentElement, pluginName, document)
  }
  createElement(tagName: string): SafeElement {
    const tag = tagName.toLowerCase()
    if (!tagWhitelist.includes(tag)) {
      console.warn(`Creation of <${tagName}> elements is restricted. Creating a <div> instead.`)
      tagName = 'div'
    } else if (tag === 'a') {
      console.warn(
        '<a> can be created but href attribute cannot be set directly for security reasons.' +
          ' Use .createAnchorElement(href: string) to create safe anchor elements.',
      )
    }
    const element = document.createElement(tagName)
    pluginElements.add(element)
    return new SafeElement(element, this.pluginName)
  }
  createAnchorElement(href: string): SafeElement {
    const anchor = document.createElement('a')
    try {
      const url = new URL(href)
      if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Invalid protocol')
      anchor.setAttribute('href', url.toString())
    } catch {
      console.warn(`Invalid URL provided for anchor element: ${href}. Setting href to '#' instead.`)
      anchor.setAttribute('href', '#')
    }
    return new SafeElement(anchor, this.pluginName)
  }
}

class SafeClassArray<T> {
  #items: T[]
  readonly __classType = 'REMOTE_REQUIRED' as const
  constructor(items: T[] = []) {
    this.#items = items
  }
  at(index: number) {
    return this.#items.at(index)
  }
  length() {
    return this.#items.length
  }
  push(item: T) {
    this.#items.push(item)
  }
}

class SafeMutationRecord {
  readonly __classType = 'REMOTE_REQUIRED' as const
  #type: string
  #target: SafeElement
  #addedNodes: SafeClassArray<SafeElement>
  #removedNodes: SafeClassArray<SafeElement>
  constructor(mutation: MutationRecord, target: Element, pluginName: string) {
    this.#type = mutation.type
    this.#target = new SafeElement(target as HTMLElement, pluginName)
    this.#addedNodes = safeElements(mutation.addedNodes, pluginName)
    this.#removedNodes = safeElements(mutation.removedNodes, pluginName)
  }
  getType() {
    return this.#type
  }
  getTarget() {
    return this.#target
  }
  getAddedNodes() {
    return this.#addedNodes
  }
  getRemovedNodes() {
    return this.#removedNodes
  }
}
type SafeMutationCallback = (mutations: SafeClassArray<SafeMutationRecord>) => void

class SafeMutationObserver {
  #observer: MutationObserver
  readonly __classType = 'REMOTE_REQUIRED' as const
  constructor(callback: SafeMutationCallback, pluginName: string) {
    this.#observer = new MutationObserver(mutations => {
      const records = mutations.flatMap(mutation => {
        // Text changes target a text node, which SafeElement cannot wrap.
        const target = mutation.target instanceof Element ? mutation.target : mutation.target.parentElement
        return target ? [new SafeMutationRecord(mutation, target, pluginName)] : []
      })
      callback(new SafeClassArray(records))
    })
  }
  observe(element: SafeElement, options: MutationObserverInit) {
    const identifier = createEntityId()
    element.setAttribute('x-identifier', identifier)
    const rawElement = document.querySelector<HTMLElement>(`[x-identifier="${identifier}"]`)
    if (rawElement) {
      this.#observer.observe(rawElement, options)
      element.setAttribute('x-identifier', '')
    }
  }
  disconnect() {
    this.#observer.disconnect()
  }
}

function validateEmbeddingTexts(texts: string[]) {
  if (!Array.isArray(texts) || !texts.every(text => typeof text === 'string')) {
    throw new Error('Texts to embed must be an array of strings')
  }
}

function validateEmbeddingQuery(query: string) {
  if (typeof query !== 'string') throw new Error('query must be a string')
}

class EmbeddingIndex {
  readonly __classType = 'REMOTE_REQUIRED' as const
  #processor = new HypaProcesser()
  #enqueue = createSerialQueue()
  #getPermission: () => Promise<boolean>
  constructor(getPermission: () => Promise<boolean>) {
    this.#getPermission = getPermission
  }
  async addText(texts: string[]) {
    validateEmbeddingTexts(texts)
    if (!(await this.#getPermission())) return
    await this.#enqueue(() => this.#processor.addText(texts))
  }
  async similaritySearchScored(query: string): Promise<[string, number][]> {
    validateEmbeddingQuery(query)
    if (!(await this.#getPermission())) return []
    return this.#processor.similaritySearchScored(query)
  }
}

function removeById<T extends { id: string }>(store: T[], id: string): T | undefined {
  const index = store.findIndex(item => item.id === id)
  if (index !== -1) return store.splice(index, 1)[0]
}

function upsertById<T extends { id: string }>(store: T[], item: T) {
  const index = store.findIndex(entry => entry.id === item.id)
  if (index === -1) store.push(item)
  else store[index] = item
}

function validateMenu(name: string, iconType: MenuDef['iconType']) {
  if (iconType !== 'html' && iconType !== 'img' && iconType !== 'none') {
    throw new Error("iconType must be 'html', 'img' or 'none'")
  }
  if (typeof name !== 'string' || name.trim() === '') throw new Error('name must be a non-empty string')
}
type ButtonLocation = 'action' | 'hamburger' | 'chat'

function storeButton(button: MenuDef, location: ButtonLocation) {
  // Re-registering an ID keeps the original menu even if the new location differs.
  for (const store of [additionalFloatingActionButtons, additionalHamburgerMenu, additionalChatMenu]) {
    const index = store.findIndex(item => item.id === button.id)
    if (index !== -1) {
      store[index] = button
      return store
    }
  }
  let target: MenuDef[]
  switch (location) {
    case 'action':
      target = additionalFloatingActionButtons
      break
    case 'hamburger':
      target = additionalHamburgerMenu
      break
    case 'chat':
      target = additionalChatMenu
      break
    default:
      throw new Error('Invalid location for button')
  }
  target.push(button)
  return target
}

const removePluginChatPanels = (pluginName: string) => {
  for (let i = chatPanelStore.length - 1; i >= 0; i--) {
    if (chatPanelStore[i].pluginName === pluginName) chatPanelStore.splice(i, 1)
  }
}
type UnloadCallback = () => unknown
const v3PluginInstances = new Map<string, { host: SandboxHost; callbacks: UnloadCallback[] }>()

async function unloadV3Plugin(pluginName: string) {
  const instance = v3PluginInstances.get(pluginName)
  v3PluginInstances.delete(pluginName)
  const callbacks = instance?.callbacks
  if (callbacks?.length) {
    const promises = callbacks.map(async callback => {
      try {
        await callback()
      } catch (error) {
        console.error(`Error unloading plugin ${pluginName}:`, error)
      }
    })
    await Promise.race([Promise.all(promises), sleep(1000)])
  }
  for (const [id, entry] of pluginEventListeners) {
    if (entry.owner.pluginName === pluginName) removePluginEventListener(id)
  }
  pluginChannels.delete(pluginName)
  try {
    instance?.host.terminate()
  } catch (error) {
    console.error(`Error terminating plugin ${pluginName}:`, error)
  }
}

let pluginPermissions = new Map<string, boolean>()
const enqueuePermissionWrite = createSerialQueue()
const pluginPermissionStateKey = 'cache/plugin-permissions/state.json'
let pluginPermissionLoadPromise: Promise<void> | null = null

async function ensurePluginPermissionStateLoaded() {
  pluginPermissionLoadPromise ??= (async () => {
    const payload = await readPersistentJson<{ decisions?: [string, boolean][] }>(pluginPermissionStateKey)
    for (const [key, granted] of payload?.decisions ?? []) {
      pluginPermissions.set(key, granted)
    }
  })()
  await pluginPermissionLoadPromise
}

export async function resetAllPluginPermissions() {
  await ensurePluginPermissionStateLoaded()
  await updatePluginPermissions(next => next.clear())
}

function updatePluginPermissions(update: (next: Map<string, boolean>) => void) {
  return enqueuePermissionWrite(async () => {
    const next = new Map(pluginPermissions)
    update(next)
    await writePersistentJson(pluginPermissionStateKey, { decisions: [...next] })
    pluginPermissions = next
  })
}

export async function editPluginPermissions({ name, script }: RisuPlugin) {
  const prefix = `${await sha256Hex(script)}_`
  await ensurePluginPermissionStateLoaded()
  const permissions = Object.keys(permissionConsentTexts) as PluginPermissionDesc[]
  const decisions = permissions
    .map(permission => {
      const granted = pluginPermissions.get(prefix + permission)
      return { permission, granted, original: granted }
    })
    .filter(row => row.original !== undefined || permissionApis[row.permission].test(script))

  /** Resets every answer when called without changes. */
  async function save(
    changes: { permission: PluginPermissionDesc; granted?: boolean }[] = permissions.map(permission => ({
      permission,
    })),
  ) {
    await updatePluginPermissions(next => {
      for (const { permission, granted } of changes) {
        if (granted === undefined) next.delete(prefix + permission)
        else next.set(prefix + permission, granted)
      }
    })
    // Reload to release previously granted DOM handles and registered hooks.
    const plugin = DBState.db.plugins.find(p => p.name === name && p.script === script)
    if (plugin && v3PluginInstances.has(name)) await reloadV3Plugin($state.snapshot(plugin))
  }

  return { decisions, save }
}

// Plugins do not declare permissions, so the editor looks for these API names in the script.
// Names built at runtime are missed, but still prompt and are listed once answered.
const permissionApis: Record<PluginPermissionDesc, RegExp> = {
  db: /\b(getDatabase|patchDatabase)\b/,
  dbWrite: /\b(setDatabase|setDatabaseLite|patchDatabase|setChar|setCharacter|setCharacterToIndex|setChatToIndex)\b/,
  mainDom: /\bgetRootDocument\b/,
  replacer: /\b(addRisuReplacer|addRisuChatListener|registerBodyIntercepter)\b/,
  inlay: /\b(readInlay|createInlay)\b/,
  fetchLogs: /\bgetFetchLogs\b/,
  provider: /\baddProvider\b/,
  sendChat: /\bsendChat\b/,
  embedding: /\b(similaritySearchScored|createEmbeddingIndex)\b/,
}

// Key order sets the dialog order. Resolve translations at prompt time.
const permissionConsentTexts: Record<PluginPermissionDesc, (pluginName: string) => string> = {
  db: pluginName => language.getFullDatabaseConsent(pluginName),
  dbWrite: pluginName => language.dbWriteConsent(pluginName),
  mainDom: pluginName => language.mainDomAccessConsent(pluginName),
  replacer: pluginName => language.replacerPermissionConsent(pluginName),
  inlay: pluginName => language.inlayPermissionConsent(pluginName),
  fetchLogs: pluginName => language.fetchLogConsent(pluginName),
  provider: pluginName => language.providerPermissionConsent(pluginName),
  sendChat: pluginName => language.sendChatConsent(pluginName),
  embedding: pluginName => language.embeddingPermissionConsent(pluginName),
}

const pluginPermissionDialogQueue = new PluginPermissionDialogQueue()
const getPluginPermission = async (pluginName: string, scriptHash: string, permissionDesc: PluginPermissionDesc) => {
  await ensurePluginPermissionStateLoaded()
  const permissionKey = `${scriptHash}_${permissionDesc}`
  return pluginPermissionDialogQueue.request(
    async () => pluginPermissions.get(permissionKey),
    async (): Promise<boolean> => {
      if (!Object.hasOwn(permissionConsentTexts, permissionDesc)) return false
      const conf = await alertConfirm(permissionConsentTexts[permissionDesc](pluginName))
      await updatePluginPermissions(next => next.set(permissionKey, conf))
      if (!conf) await alertNormalWait(language.pluginPermissionDenyGuide.replace('{}', pluginName))
      return conf
    },
  )
}

const providerRequestContextMetadataKey = 'risuai.pluginProviderRequestContext'
const pluginDirectRequestPolicy = {
  kind: 'ephemeral',
  durability: 'off',
  providerRoute: 'direct',
} as const satisfies LLMExecutionPolicy

function sanitizePluginFetchOptions(options?: FetchNativeArgs): FetchNativeArgs {
  return {
    method: (options?.method?.toUpperCase() ?? 'POST') as FetchNativeArgs['method'],
    body: options?.body,
    headers: Object.fromEntries(new Headers(options?.headers).entries()),
    signal: options?.signal,
    requestTimeoutMs: options?.requestTimeoutMs,
  }
}

function providerFetchContext(url: string, options: FetchNativeArgs, context?: PluginProviderRequestContext) {
  if (!context) return
  const request = context.generationRequest
  const { generation, responseDecoder } = classifyPluginProviderFetch(
    url,
    options,
    request?.workflow?.dependency?.placeholder,
  )
  if (!generation) return
  if (!request) return context
  // The server decodes a copy for recovery while the plugin parses the raw response.
  const job = {
    ...request.job,
    adapterKind: request.job.adapterKind ?? responseDecoder?.adapterKind,
    responseDecoder,
  }
  return { ...context, generationRequest: { ...request, job } }
}

function getConfiguredComfyUrls() {
  try {
    const settings = getCurrentImageGenerationPreset(getDatabase()).settings
    const url = settings.sdProvider === 'comfyui' ? settings.comfyUiUrl : ''
    return typeof url === 'string' && url.trim() ? [url] : []
  } catch {
    return []
  }
}

function storageAliases(name: 'PluginStorage' | 'SafeLocalStorage') {
  return {
    getItem: `_get${name}`,
    setItem: `_set${name}`,
    removeItem: `_remove${name}`,
    clear: `_clear${name}`,
    key: `_key${name}`,
    keys: `_keys${name}`,
    length: `_length${name}`,
  }
}

function connectPluginInput(iframe: HTMLIFrameElement, port: MessagePort) {
  pluginFrames.set(iframe, port)
  const hotkeys = () => DBState.db.hotkeys.filter(key => paletteScope(key.action))
  const taps = () => fingerTapActions(DBState.db.mobileGestures)
  const dispose = $effect.root(() => {
    $effect(() => {
      port.postMessage({
        enabled: keiClipboardEnabled(),
        hasText: keiClipboard.entries.length > 0,
        hotkeys: $state.snapshot(hotkeys()),
        taps: Object.fromEntries(Object.entries(taps()).filter(([, action]) => paletteScope(action))),
      } satisfies PluginBindings)
    })
  })
  port.onmessage = async ({ data, ports: [reply] }: MessageEvent<PluginInput>) => {
    const respond = (text: string | null) => {
      reply?.postMessage(text)
      reply?.close()
    }
    if (document.activeElement !== iframe) return respond(null)
    if ('copy' in data) {
      if (keiClipboardEnabled()) addKeiClipboardText(data.copy)
      return
    }
    if ('paste' in data) return respond(await resolveKeiClipboardPaste(data.paste))
    const { input } = data
    const action = typeof input === 'number' ? taps()[input] : hotkeys().find(key => hotkeyMatches(key, input))?.action
    const scope = paletteScope(action)
    if (!scope || doingAlert() || overlayState.commandPalette) return respond(null)
    openCommandPalette({ scope }, reply ? respond : null)
  }
  return () => {
    pluginFrames.delete(iframe)
    dispose()
    port.close()
  }
}

export type PluginHostApi = ReturnType<typeof makeRisuaiAPIV3>

function makeRisuaiAPIV3(iframe: HTMLIFrameElement, plugin: RisuPlugin, onUnload: (callback: UnloadCallback) => void) {
  const { name: pluginName, script: pluginScript } = plugin
  const apis = createPluginApis(pluginName)
  let restorePopovers: (() => void) | undefined
  const hideContainer = () => {
    iframe.style.display = 'none'
    restorePopovers?.()
    restorePopovers = undefined
  }
  onUnload(hideContainer)
  let hasPanelCleanup = false
  let scriptHash: Promise<string> | undefined
  const getPermissionDecision = async (permission: PluginPermissionDesc) => {
    scriptHash ??= sha256Hex(pluginScript)
    return getPluginPermission(pluginName, await scriptHash, permission)
  }
  const getPermission = async (permission: PluginPermissionDesc) => (await getPermissionDecision(permission)).granted
  const withDbWrite =
    <A extends unknown[], R>(write: (...args: A) => R) =>
    async (...args: A): Promise<Awaited<R> | undefined> => {
      const { granted, waited } = await getPermissionDecision('dbWrite')
      if (!granted) return
      // The payload predates the dialog; applying it could overwrite chat updates made meanwhile.
      if (waited) {
        notifyInfo(language.dbWriteAllowedNextWrite(pluginName), { id: `plugin-db-write:${pluginName}` })
        throw new Error(
          'dbWrite was granted while this write waited, so it was not applied.' +
            ' Read the data again and retry, or call requestPluginPermission("dbWrite") before writing.',
        )
      }
      return await write(...args)
    }
  const patchDatabase = withDbWrite(apis.patchDatabase)
  const pluginRequestContexts = new Map<string, PluginProviderRequestContext>()
  const fetchPluginNetwork = (url: string, options: FetchNativeArgs, legacyStringBody?: string) => {
    const token = getRpcAbortSignalMetadata(options.signal, providerRequestContextMetadataKey)
    const provider = resolveProviderRequestContext(pluginRequestContexts, token)
    const { url: authorizedUrl, useServer } = authorizePluginRequest(url, {
      keiUrl: window.location.href,
      comfyUrls: getConfiguredComfyUrls(),
      providerActive: !!provider,
      method: options.method,
    })
    if (!useServer) {
      options.llmExecutionPolicy = pluginDirectRequestPolicy
      options.redirect = 'error'
    } else {
      const context = providerFetchContext(
        authorizedUrl,
        legacyStringBody === undefined ? options : { ...options, body: legacyStringBody },
        provider,
      )
      options.llmExecutionPolicy = context?.llmExecutionPolicy
        ? { ...context.llmExecutionPolicy, providerRoute: 'server' }
        : EPHEMERAL_SERVER_LLM_EXECUTION
      if (context) {
        options.chatId = context.chatId
        options.generationRequest = context.generationRequest
        // Legacy generation calls forward pre-encoded strings verbatim.
        if (legacyStringBody !== undefined && context.generationRequest) {
          options.body = legacyStringBody
        }
      }
    }
    return apis.nativeFetch(authorizedUrl, options)
  }
  const setChar = withDbWrite(apis.setChar)
  const registerHook =
    <A extends unknown[]>(add: (...args: A) => void, remove: (...args: A) => void, permission?: 'replacer') =>
    async (...args: A) => {
      if (permission && !(await getPermission(permission))) return
      add(...args)
      onUnload(() => remove(...args))
    }
  return {
    risuFetch: async (url: string, options?: Parameters<typeof apis.risuFetch>[1] & { signal?: AbortSignal }) => {
      console.error(
        '[DEPRECATION WARNING] risuFetch is deprecated and will be removed in future versions.' +
          ' Please use nativeFetch instead.',
      )
      try {
        const form = options?.body instanceof URLSearchParams
        const safeOptions = sanitizePluginFetchOptions({
          ...options,
          body: form ? options.body.toString() : (JSON.stringify(options?.body) ?? ''),
          signal: options?.abortSignal ?? options?.signal,
        })
        safeOptions.headers['content-type'] ??= form ? 'application/x-www-form-urlencoded' : 'application/json'
        const rawResponse = options?.rawResponse
        const response = await fetchPluginNetwork(
          url,
          safeOptions,
          typeof options?.body === 'string' ? options.body : undefined,
        )
        return await readGlobalFetchResponse(response, rawResponse)
      } catch (error) {
        return { ok: false, data: `${error}`, headers: {}, status: 400 }
      }
    },
    nativeFetch: async (url: string, options?: FetchNativeArgs) =>
      fetchPluginNetwork(url, sanitizePluginFetchOptions(options)),
    getChar: apis.getChar,
    setChar,
    addProvider: (name: string, func: PluginProviderFunction, options?: { model?: Partial<LLMModel> }) => {
      console.warn(
        '[WARN] addProvider is a powerful API that can potentially be unsafe if used incorrectly.' +
          " addProvider's functionality might be limited or changed in future updates to ensure security." +
          ' please use other APIs if possible.',
      )
      const provider: PluginProviderFunction = async (arg, abortSignal) => {
        if (!(await getPermission('provider'))) {
          return { success: false, content: `Provider permission denied for plugin '${plugin.name}'` }
        }
        arg.mode = 'v3'
        const context = arg[pluginProviderRequestContextKey]
        if (!context) return func(arg, abortSignal)
        const token = createEntityId()
        if (abortSignal) setRpcAbortSignalMetadata(abortSignal, providerRequestContextMetadataKey, token)
        return withProviderRequestContext(
          pluginRequestContexts,
          token,
          context,
          abortSignal ?? new AbortController().signal,
          () => func(arg, abortSignal),
        )
      }
      pluginRuntime.providers.set(name, provider)
      const id = `${PLUGIN_MODEL_ID_PREFIX}${name}`
      const model = options?.model
      const modelData: LLMModel = $state({
        id,
        name: model?.name ?? name,
        shortName: model?.shortName ?? name,
        fullName: model?.fullName ?? name,
        internalID: model?.internalID ?? id,
        provider: LLMProvider.AsIs,
        format: LLMFormat.Plugin,
        flags: model?.flags ?? [LLMFlags.hasFullSystemPrompt],
        parameters: model?.parameters ?? [...DEFAULT_PLUGIN_PARAMETERS],
        tokenizer: model?.tokenizer ?? LLMTokenizer.Unknown,
      })
      upsertById(v3ProviderModels, modelData)
      onUnload(() => {
        if (pluginRuntime.providers.get(name) === provider) pluginRuntime.providers.delete(name)
        const metaIndex = v3ProviderModels.indexOf(modelData)
        if (metaIndex !== -1) v3ProviderModels.splice(metaIndex, 1)
      })
    },
    addTTSPreprocessor: registerHook(registerTTSPreprocessor, unregisterTTSPreprocessor),
    addTTSPostprocessor: registerHook(registerTTSPostprocessor, unregisterTTSPostprocessor),
    addRisuScriptHandler: (...args: Parameters<typeof apis.addRisuScriptHandler>) => {
      apis.addRisuScriptHandler(...args)
      onUnload(() => apis.removeRisuScriptHandler(...args))
    },
    removeRisuScriptHandler: apis.removeRisuScriptHandler,
    addRisuReplacer: registerHook(apis.addRisuReplacer, apis.removeRisuReplacer, 'replacer'),
    removeRisuReplacer: apis.removeRisuReplacer,
    addRisuChatListener: registerHook(apis.addRisuChatListener, apis.removeRisuChatListener, 'replacer'),
    removeRisuChatListener: apis.removeRisuChatListener,
    setDatabaseLite: withDbWrite((db: Record<string, unknown>) => {
      const prepared = prepareDatabaseWrite(db)
      delete prepared.plugins
      return apis.setDatabaseLite(prepared)
    }),
    setDatabase: withDbWrite((db: Record<string, unknown>) => apis.setDatabase(prepareDatabaseWrite(db))),
    loadPlugins: apis.loadPlugins,
    readImage: apis.readImage,
    readInlay: async (id: string) => {
      if (!(await getPermission('inlay'))) return null
      const asset = await getInlayAsset(id)
      return asset && { ...asset, created: (await getInlayMeta(id))?.createdAt }
    },
    createInlay: async (data: Uint8Array | string, options?: { name?: string }) => {
      // Remote URLs would bypass the plugin network policy.
      if (!(data instanceof Uint8Array) && !(typeof data === 'string' && /^data:image\//i.test(data))) {
        throw new Error('createInlay expects image bytes or an image data URI')
      }
      if (!(await getPermission('inlay'))) return null
      const name = typeof options?.name === 'string' && options.name ? options.name : undefined
      const bytes = typeof data === 'string' ? new Uint8Array(await (await fetch(data)).arrayBuffer()) : data
      return writeInlayImage(bytes, { name })
    },
    saveAsset: apis.saveAsset,
    getDatabase: async (includeOnly: string[] | 'all' = 'all', options?: unknown) => {
      const filter = parseFieldFilter(options, allowedDbKeys)
      if (!(await getPermission('db'))) return null
      return apis.getDatabaseSnapshot(includeOnly, filter)
    },
    patchDatabase: async (operations: unknown) => {
      const patch = parseDatabasePatch(operations, allowedDbKeys)
      // A test lets the plugin probe a value without calling getDatabase.
      if (patch.tests.length && !(await getPermission('db'))) return false
      return (await patchDatabase(patch)) ?? false
    },
    installPlugin: handlePluginInstallViaPlugin,
    changeColorScheme,
    setColorScheme: (scheme: ColorScheme | LegacyColorScheme) => {
      const normalizedScheme = normalizeColorScheme(scheme)
      if (normalizedScheme == null) throw new Error('Invalid color scheme')
      const db = DBState.db
      db.colorSchemeName = 'custom'
      db.colorScheme = normalizedScheme
      updateColorScheme()
    },
    getColorScheme: () => ({
      name: DBState.db.colorSchemeName,
      scheme: withLegacyColorSchemeAliases($state.snapshot(DBState.db.colorScheme)),
    }),
    changeTextTheme: (name: string) => {
      if (name === 'custom' || normalizeTextTheme(name) !== name) {
        throw new Error(`Invalid text theme: ${name}`)
      }
      DBState.db.textTheme = name
      updateTextThemeAndCSS()
    },
    setCustomTextTheme: (theme: TextThemeColors) => {
      // The first missing key determines the plugin-facing error.
      const requiredKeys = [
        'FontColorStandard',
        'FontColorBold',
        'FontColorItalic',
        'FontColorItalicBold',
        'FontColorQuote1',
        'FontColorQuote2',
      ] as const
      for (const key of requiredKeys) {
        if (typeof theme[key] !== 'string') throw new Error(`Invalid text theme: missing or invalid '${key}'`)
      }
      DBState.db.textTheme = 'custom'
      DBState.db.customTextTheme = theme
      updateTextThemeAndCSS()
    },
    getTextTheme: () => ({
      name: DBState.db.textTheme,
      customTheme: $state.snapshot(DBState.db.customTextTheme),
    }),
    getArg: apis.getArg,
    setArg: apis.setArg,
    getArgument: async (key: string) => getDatabase().plugins.find(p => p.name === plugin.name)?.realArg[key],
    setArgument: async (key: string, value: string) => {
      for (const p of getDatabase().plugins) {
        if (p.name === plugin.name) p.realArg[key] = value
      }
    },
    getCharacterFromIndex: (index: number) => {
      const id = Object.keys(DBState.db.characters)[index]
      return id ? withChatSelection($state.snapshot(DBState.db.characters[id])) : null
    },
    setCharacterToIndex: withDbWrite((index: number, char: character) => {
      const id = Object.keys(DBState.db.characters)[index]
      if (!id) return
      ensureDatabaseIds({ characters: [char] })
      normalizeCharacterChats(char)
      initializeChatSelection(char, true)
      logRemovedTriggerCode(migrateDatabaseTriggers({ characters: [char] }))
      DBState.db.characters[id] = char
      saveWrittenCharacters([char])
    }),
    getChatFromIndex,
    parseRisuChat: async (
      text: string,
      options?: {
        messageIndex?: number
        role?: string
        processRegex?: boolean
        runVar?: boolean
        rmVar?: boolean
        tokenizeAccurate?: boolean
        cbsConditions?: CbsConditions
      },
    ) => {
      const char = getCurrentCharacter()
      if (!char) throw new Error('No character selected')
      const chat = char.chats?.[getChatPage(char)]
      if (!chat) throw new Error('No active chat found')
      const chatID = options?.messageIndex ?? -1
      if (!Number.isInteger(chatID) || chatID < -1 || chatID >= chat.message.length) {
        throw new Error(`Invalid messageIndex: ${chatID}`)
      }
      const { role, runVar, rmVar, tokenizeAccurate, processRegex } = options ?? {}
      const cbsConditions: CbsConditions = {
        ...(role ? { chatRole: role } : {}),
        ...options?.cbsConditions,
      }
      const parsed = risuChatParser(text ?? '', {
        chara: char,
        chatID,
        role,
        runVar,
        rmVar,
        tokenizeAccurate,
        cbsConditions,
      })
      return processRegex ? (await processScriptFull(char, parsed, 'editprocess', chatID, cbsConditions)).data : parsed
    },
    setChatToIndex: withDbWrite(setChatToIndex),
    getCurrentCharacterIndex: () => selIdState.selId,
    getCurrentChatIndex: () => getChatPage(getCurrentCharacter()),
    getCurrentLorebookEntries: () => {
      const char = getCurrentCharacter()
      if (!char) return []
      const chatLore = char.chats?.[getChatPage(char)]?.localLore ?? []
      return $state.snapshot((char.globalLore ?? []).concat(chatLore, getModuleLorebooks()))
    },
    getCharacter: apis.getChar,
    setCharacter: setChar,
    showContainer: (type: 'fullscreen' = 'fullscreen') => {
      iframe.style.display = 'block'
      if (type !== 'fullscreen') return
      restorePopovers ??= suspendPopovers()
      if (iframe.parentElement !== document.body) document.body.appendChild(iframe)
      Object.assign(iframe.style, {
        position: 'fixed',
        top: '0',
        left: '0',
        width: '100%',
        height: '100%',
        border: 'none',
        zIndex: overlayLayerMinimum - 1,
      })
    },
    hideContainer,
    getRootDocument: async () => ((await getPermission('mainDom')) ? new SafeDocument(document, plugin.name) : null),
    registerSetting: (
      name: string,
      callback: () => void,
      icon = '',
      iconType: MenuDef['iconType'] = 'none',
      providedId?: string,
    ) => {
      validateMenu(name, iconType)
      const id = providedId || createEntityId()
      upsertById(additionalSettingsMenu, { id, name, icon, iconType, callback })
      onUnload(() => removeById(additionalSettingsMenu, id))
      return { id }
    },
    registerBodyIntercepter: async (callback: (typeof bodyIntercepterStore)[number]['callback']) => {
      if (!(await getPermission('replacer'))) return null
      const id = createEntityId()
      bodyIntercepterStore.push({ id, callback })
      onUnload(() => removeById(bodyIntercepterStore, id))
      return { id }
    },
    unregisterBodyIntercepter: (id: string) => {
      removeById(bodyIntercepterStore, id)
    },
    registerButton: (
      arg: Pick<MenuDef, 'name' | 'icon' | 'iconType'> & { location?: ButtonLocation; id?: string },
      callback: () => void,
    ) => {
      const { name, icon, iconType, id: providedId } = arg
      const location = arg.location || 'action'
      validateMenu(name, iconType)
      if (typeof icon !== 'string') throw new Error('icon must be a string')
      const id = providedId || createEntityId()
      let menuKey: string | undefined
      if (location === 'hamburger' || location === 'chat') {
        if (providedId) {
          menuKey = pluginSidebarMenuKey(providedId)
        } else {
          const menus = location === 'chat' ? additionalChatMenu : additionalHamburgerMenu
          const count = menus.filter(item => item.pluginName === plugin.name && item.name === name).length
          menuKey = automaticPluginSidebarMenuKey(plugin.name, name, count)
        }
      }
      const store = storeButton({ name, pluginName: plugin.name, menuKey, icon, iconType, callback, id }, location)
      if (menuKey) rememberPluginMenuItem(DBState.db, menuKey, plugin.name)
      onUnload(() => removeById(store, id))
      return { id }
    },
    setChatPanel: (content: string | null, options: { id?: string; className?: string } = {}) => {
      const id = options.id || `${plugin.name}:default`
      if (content === null || content === '') {
        removeById(chatPanelStore, id)
        return { id }
      }
      if (typeof content !== 'string') throw new Error('content must be a string or null')
      upsertById(chatPanelStore, {
        id,
        pluginName: plugin.name,
        html: DOMPurify.sanitize(content),
        className:
          typeof options.className === 'string'
            ? DOMPurify.sanitize(options.className, { ALLOWED_TAGS: [], ALLOWED_ATTR: [] })
            : undefined,
      })
      if (!hasPanelCleanup) {
        onUnload(() => removePluginChatPanels(pluginName))
        hasPanelCleanup = true
      }
      return { id }
    },
    registerMCP: registerMCPModule,
    unregisterMCP: unregisterMCPModule,
    unregisterUIPart: (id: string) => {
      removeById(additionalSettingsMenu, id)
      removeById(additionalFloatingActionButtons, id)
      const hamburger = removeById(additionalHamburgerMenu, id)
      if (hamburger) removeSidebarMenuKeys(DBState.db, [hamburger.menuKey ?? pluginSidebarMenuKey(id)])
      removeById(additionalChatMenu, id)
      removeById(chatPanelStore, id)
    },
    log: (message: string) => debugPlugin(plugin.name, message),
    createMutationObserver(callback: SafeMutationCallback): SafeMutationObserver {
      const observer = new SafeMutationObserver(callback, plugin.name)
      onUnload(() => observer.disconnect())
      return observer
    },
    onUnload,
    getFetchLogs: async () => {
      if (!(await getPermission('fetchLogs'))) return null
      return (await getFetchLogs()).map(log => ({
        url: redactFetchLogUrl(log.url),
        body: log.body,
        status: log.status,
        response: log.response,
      }))
    },
    alert: alertNormal,
    alertConfirm: (msg: string) => alertConfirm(msg),
    alertError,
    getRuntimeInfo: () => ({ apiVersion: '3.0', platform: 'node', saveMethod: 'local' }),
    getLocalPluginStorage: () => new SafeLocalPluginStorage(plugin.name),
    checkCharOrder,
    requestPluginPermission: getPermission,
    _getPropertiesForInitialization: () => {
      const props = { apiVersion: '3.0', apiVersionCompatibleWith: ['3.0'] }
      return { ...props, list: Object.keys(props) }
    },
    _getPluginStorage: apis.pluginStorage.getItem,
    _setPluginStorage: (key: string, value: string) => {
      apis.pluginStorage.setItem(key, value)
      recordOwner(key, plugin.name)
    },
    _removePluginStorage: (key: string) => {
      apis.pluginStorage.removeItem(key)
      removeOwner(key)
    },
    _clearPluginStorage: () => {
      apis.pluginStorage.clear()
      clearOwners()
    },
    _keyPluginStorage: apis.pluginStorage.key,
    _keysPluginStorage: apis.pluginStorage.keys,
    _lengthPluginStorage: apis.pluginStorage.length,
    _getSafeLocalStorage: apis.safeLocalStorage.getItem,
    _setSafeLocalStorage: (key: string, value: string) => apis.safeLocalStorage.setItem(key, value),
    _removeSafeLocalStorage: (key: string) => apis.safeLocalStorage.removeItem(key),
    _clearSafeLocalStorage: () => apis.safeLocalStorage.clear(),
    _keySafeLocalStorage: (index: number) => apis.safeLocalStorage.key(index),
    _keysSafeLocalStorage: apis.safeLocalStorage.keys,
    _lengthSafeLocalStorage: () => apis.safeLocalStorage.length,
    searchTranslationCache: searchLLMCache,
    getTranslationCache: getLLMCache,
    _getAliases: () => ({
      pluginStorage: storageAliases('PluginStorage'),
      safeLocalStorage: storageAliases('SafeLocalStorage'),
    }),
    runLLMModel: async (options: {
      mode: ModelModeExtended
      messages: OpenAIChat[]
      allowPlugins?: boolean
      abortSignal?: AbortSignal
    }) => {
      return requestChatDataMain(
        {
          formated: options.messages,
          bias: {},

          // Require explicit opt-in to avoid recursive calls between provider plugins.
          blockPlugins: !options.allowPlugins,
        },
        retireEmotionMode(options.mode),
        options.abortSignal,
      )
    },
    similaritySearchScored: async (query: string, documents: string[]) => {
      validateEmbeddingQuery(query)
      validateEmbeddingTexts(documents)
      if (!(await getPermission('embedding'))) return []
      const processor = new HypaProcesser()
      await processor.addText(documents)
      return processor.similaritySearchScored(query)
    },
    createEmbeddingIndex: async () => {
      if (!(await getPermission('embedding'))) return null
      return new EmbeddingIndex(() => getPermission('embedding'))
    },
    sendChat: async (message: string) => {
      if (!(await getPermission('sendChat'))) return false
      if (typeof message !== 'string') throw new Error('Message must be a string')
      if (chatProcessState.busy) throw new Error('A chat is already in progress')
      const char = getCurrentCharacter()
      if (!char) throw new Error('No character selected')
      const chat = char.chats[getChatPage(char)]
      if (!chat) throw new Error('No active chat found')
      const binding = resolveChatModelBinding(chat, 'model')
      if (binding.kind === 'modelPreset' && binding.preset.profileSnapshot.adapterKind === 'plugin') {
        // Prevent a provider plugin from recursively triggering itself through sendChat.
        throw new Error('Sending chat with plugin-based model is currently blocked')
      }
      if (message) chat.message.push(ensureMessageId({ role: 'user', data: message, time: Date.now() }))
      try {
        await processSendChat(-1, {})
      } finally {
        // Plugin calls must also clear the UI's busy state.
        chatProcessState.busy = false
      }
      return true
    },
    addPluginChannelListener: (channelName: string, callback: ChannelListener) => {
      let channels = pluginChannels.get(plugin.name)
      if (!channels) {
        channels = new Map()
        pluginChannels.set(plugin.name, channels)
      }
      if (!channels.has(channelName)) onUnload(() => channels.delete(channelName))
      channels.set(channelName, callback)
    },
    postPluginChannelMessage: (pluginName: string, channelName: string, message: unknown) => {
      const currentPluginName = plugin.name
      const receiverPlugin = DBState.db.plugins.find(p => p.name === pluginName)
      if (!receiverPlugin) {
        console.warn(
          `[RisuAI Plugin: ${currentPluginName}] Attempted to send message to non-existent plugin` +
            ` '${pluginName}' on channel '${channelName}'.`,
        )
        return
      }
      if (!receiverPlugin.allowedIPC?.includes(currentPluginName)) {
        console.warn(
          `[RisuAI Plugin: ${currentPluginName}] Attempted to send message to plugin '${pluginName}'` +
            ' but receiver plugin does not allow IPC communication from this plugin.' +
            ` declare //@allowed-ipc ${currentPluginName} in the reciver plugin script` +
            ' to allow IPC communication.',
        )
        return
      }
      if (!plugin.allowedIPC?.includes(receiverPlugin.name)) {
        console.warn(
          `[RisuAI Plugin: ${currentPluginName}] Attempted to send message to plugin '${pluginName}'` +
            ' but the sender plugin does not allow IPC communication to this plugin.' +
            ` declare //@allowed-ipc ${receiverPlugin.name} in the sender plugin script` +
            ' to allow IPC communication.',
        )
        return
      }
      const callback = pluginChannels.get(pluginName)?.get(channelName)
      if (callback) callback(message, { sender: currentPluginName, channel: channelName })
    },
    saveSecretHeader: async (_key: string, _value: string | string[]) => {
      console.warn(
        `[RisuAI Plugin: ${plugin.name}] saveServerSecret is not implemented yet. This API is intended` +
          ' for securely storing sensitive information like API keys with write-only access for plugins.' +
          ' Please avoid using this API until it is implemented.',
      )
    },
  }
}

export async function loadV3Plugins(plugins: RisuPlugin[]) {
  await Promise.all([...v3PluginInstances.keys()].map(unloadV3Plugin))
  for (const id of pluginEventListeners.keys()) removePluginEventListener(id)
  pluginChannels.clear()
  for (const registrations of Object.values(pluginRuntime)) registrations.clear()
  v3ProviderModels.length = 0
  await Promise.all(plugins.map(executePluginV3))
}

export async function reloadV3Plugin(plugin: RisuPlugin) {
  await unloadV3Plugin(plugin.name)
  await executePluginV3(plugin)
}

async function executePluginV3(plugin: RisuPlugin) {
  if (v3PluginInstances.has(plugin.name)) return debugPlugin(plugin.name, 'Plugin is already running. Skipping load.')
  const iframe = document.createElement('iframe')
  iframe.style.display = 'none'
  document.body.appendChild(iframe)
  const callbacks: UnloadCallback[] = []
  const onUnload = (callback: UnloadCallback) => {
    callbacks.push(callback)
  }
  const host = new SandboxHost(makeRisuaiAPIV3(iframe, plugin, onUnload))
  v3PluginInstances.set(plugin.name, { host, callbacks })
  host.run(iframe, plugin.script, port => onUnload(connectPluginInput(iframe, port)))
  debugPlugin(plugin.name, 'Loaded API V3 plugin.')
}

globalThis.__debugV3Plugin = (code: string | (() => unknown), pluginName = '') => {
  if (code instanceof Function) code = `(${code.toString()})()`
  const instance = pluginName === '' ? v3PluginInstances.values().next().value : v3PluginInstances.get(pluginName)
  if (!instance) throw new Error(`Plugin ${pluginName} not found.`)
  return instance.host.executeInIframe(code)
}
