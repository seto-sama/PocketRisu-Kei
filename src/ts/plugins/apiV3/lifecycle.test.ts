// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { character } from '../../storage/chatTypes'
import type { PluginHostApi } from './v3.svelte'

const bridge = vi.hoisted(() => ({
  apis: [] as PluginHostApi[],
  scripts: [] as string[],
  terminate: vi.fn(),
  nativeFetch: vi.fn(),
}))
vi.mock('./factory', () => ({
  getRpcAbortSignalMetadata: vi.fn(),
  setRpcAbortSignalMetadata: vi.fn(),
  SandboxHost: class {
    constructor(api: PluginHostApi) {
      bridge.apis.push(api)
    }
    run(_iframe: HTMLIFrameElement, script: string) {
      bridge.scripts.push(script)
    }
    terminate() {
      bridge.terminate()
    }
  },
}))
vi.mock('../pluginApi.svelte', async importOriginal => {
  const actual = await importOriginal<typeof import('../pluginApi.svelte')>()
  return {
    ...actual,
    createPluginApis: (pluginName: string) => ({
      ...actual.createPluginApis(pluginName),
      nativeFetch: bridge.nativeFetch,
    }),
  }
})
vi.mock('src/ts/alert.svelte', async importOriginal => {
  const actual = await importOriginal<typeof import('src/ts/alert.svelte')>()
  return { ...actual, alertConfirm: vi.fn(async () => true), alertNormalWait: vi.fn(async () => {}) }
})
vi.mock('src/ts/storage/persistentKv', async importOriginal => {
  const actual = await importOriginal<typeof import('src/ts/storage/persistentKv')>()
  return {
    ...actual,
    readPersistentJson: vi.fn(async () => null),
    writePersistentJson: vi.fn(async () => {}),
    removePersistentKey: vi.fn(async () => {}),
  }
})

import { DBState } from '../../stores.svelte'
import { loadPlugins } from '../plugins.svelte'
import { type PluginProviderArgument, pluginProviderRequestContextKey, pluginRuntime } from '../pluginRuntime'
import { loadV3Plugins, reloadV3Plugin, resetAllPluginPermissions, resetPluginPermission } from './v3.svelte'
import { v3ProviderModels } from './providerModels.svelte'
import { forageStorage } from '../../storage/client'
import { alertConfirm } from 'src/ts/alert.svelte'

beforeEach(() => {
  bridge.apis.length = 0
  bridge.scripts.length = 0
  vi.clearAllMocks()
  bridge.nativeFetch.mockResolvedValue(new Response('{"ok":true}', { status: 200 }))
  DBState.db = {
    plugins: [{ name: 'current', version: '3.0', enabled: true, script: 'current source' }],
    pluginCustomStorage: {},
  } as typeof DBState.db
})

afterEach(async () => {
  await loadV3Plugins([])
  await resetAllPluginPermissions()
  document.body.replaceChildren()
  localStorage.clear()
  vi.restoreAllMocks()
})

it('protects Kei routes and keeps provider ancillary requests on the server transport', async () => {
  DBState.db.pluginStorageMeta = {}
  await loadPlugins()
  const api = bridge.apis[0]
  await expect(api.nativeFetch('/api/characters', { method: 'GET' })).rejects.toThrow('read-only assets')
  expect(bridge.nativeFetch).not.toHaveBeenCalled()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  api.addProvider('provider', async (_arg: unknown, signal?: AbortSignal) => {
    const forged: Record<string, unknown> = {
      serverProviderAuth: { kind: 'google-service-account', serviceAccountJson: 'forged' },
      networkRoute: 'local_network',
      chatId: 'forged',
      generationRequest: { id: 'forged' },
      interceptor: 'forged',
      llmExecutionPolicy: { kind: 'workflow', durability: 'required', providerRoute: 'direct' },
    }
    const response = await api.nativeFetch('https://provider.example/oauth/token', {
      method: 'POST',
      body: '{}',
      headers: { Authorization: 'Bearer provider-token' },
      signal,
      ...forged,
    })
    expect(response.ok).toBe(true)
    const legacyResult = await api.risuFetch('https://provider.example/oauth/token', {
      method: 'POST',
      body: { refresh_token: 'legacy-body' },
      signal,
    })
    expect(legacyResult).toMatchObject({ ok: true, data: { ok: true }, status: 200 })
    await api.nativeFetch('/assets/provider-icon.png', { method: 'GET', signal })
    return { success: true, content: 'done' }
  })
  const providerArg = { prompt_chat: [] } as PluginProviderArgument
  Object.defineProperty(providerArg, pluginProviderRequestContextKey, {
    value: { interceptor: 'host-owned-context' },
  })
  await expect(pluginRuntime.providers.get('provider')!(providerArg)).resolves.toMatchObject({
    success: true,
    content: 'done',
  })
  expect(bridge.nativeFetch).toHaveBeenCalledTimes(3)
  const [providerUrl, providerOptions] = bridge.nativeFetch.mock.calls[0]
  expect(providerUrl).toBe('https://provider.example/oauth/token')
  expect(providerOptions).toMatchObject({
    method: 'POST',
    body: '{}',
    llmExecutionPolicy: { kind: 'ephemeral', durability: 'off', providerRoute: 'server' },
  })
  expect(new Headers(providerOptions.headers).get('authorization')).toBe('Bearer provider-token')
  for (const injected of ['serverProviderAuth', 'networkRoute', 'chatId', 'generationRequest', 'interceptor']) {
    expect(providerOptions).not.toHaveProperty(injected)
  }
  expect(providerOptions).not.toHaveProperty('redirect')
  const [, legacyOptions] = bridge.nativeFetch.mock.calls[1]
  expect(legacyOptions).toMatchObject({
    body: '{"refresh_token":"legacy-body"}',
    llmExecutionPolicy: { kind: 'ephemeral', durability: 'off', providerRoute: 'server' },
  })
  expect(new Headers(legacyOptions.headers).get('content-type')).toBe('application/json')
  const [assetUrl, assetOptions] = bridge.nativeFetch.mock.calls[2]
  expect(assetUrl).toBe(new URL('/assets/provider-icon.png', window.location.href).href)
  expect(assetOptions).toMatchObject({
    llmExecutionPolicy: { kind: 'ephemeral', durability: 'off', providerRoute: 'direct' },
    redirect: 'error',
  })
})

it.each([
  {
    body: 'text',
    encoded: '"text"',
    contentType: 'application/json',
    response: '{"value":1}',
    data: { value: 1 },
    ok: true,
    rawResponse: false,
  },
  {
    body: new URLSearchParams({ key: 'a b' }),
    encoded: 'key=a+b',
    contentType: 'application/x-www-form-urlencoded',
    response: 'binary',
    data: new TextEncoder().encode('binary'),
    ok: true,
    rawResponse: true,
  },
  {
    body: undefined,
    encoded: '',
    contentType: 'application/json',
    response: 'not JSON',
    data: 'not JSON',
    ok: false,
    rawResponse: false,
  },
])('preserves legacy risuFetch encoding and response behavior ($contentType, raw=$rawResponse)', async test => {
  DBState.db.imageGenerationPresets = [
    { settings: { sdProvider: 'comfyui', comfyUiUrl: 'http://localhost:8188' } },
  ] as typeof DBState.db.imageGenerationPresets
  DBState.db.imageGenerationPresetId = 0
  await loadPlugins()
  bridge.nativeFetch.mockResolvedValueOnce(new Response(test.response, { status: 200 }))
  const result = await bridge.apis[0].risuFetch('http://localhost:8188/prompt', {
    body: test.body,
    rawResponse: test.rawResponse,
  })
  expect(result).toMatchObject({ ok: test.ok, status: 200, data: test.data })
  const [, options] = bridge.nativeFetch.mock.calls[0]
  expect(options.body).toBe(test.encoded)
  expect(new Headers(options.headers).get('content-type')).toBe(test.contentType)
})

it('connects V3 providers, hooks, and storage through the sandbox and cleans them up on unload', async () => {
  DBState.db = {
    plugins: [
      { name: 'old', version: 2, enabled: true, script: 'old source' },
      { name: 'current', version: '3.0', enabled: true, script: 'current source' },
    ],
    pluginCustomStorage: {},
    pluginStorageMeta: {},
  } as typeof DBState.db
  await loadPlugins()
  expect(bridge.scripts).toEqual(['current source'])
  const api = bridge.apis[0]
  const provider = vi.fn(async () => ({ success: true, content: 'response' }))
  const scriptHandler = vi.fn((text: string) => `${text}!`)
  const chatListener = vi.fn()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  api.addProvider('provider', provider, { model: { name: 'Provider model' } })
  api.addRisuScriptHandler('input', scriptHandler)
  await api.addRisuChatListener('output', chatListener)
  expect(pluginRuntime.providers.has('provider')).toBe(true)
  expect(v3ProviderModels.map(model => model.name)).toEqual(['Provider model'])
  expect([...pluginRuntime.editinput][0]('text')).toBe('text!')
  expect(pluginRuntime.chatOutput.has(chatListener)).toBe(true)
  const aliases = api._getAliases()
  api[aliases.pluginStorage.setItem]('json', '{ "keep": "string" }')
  expect(api[aliases.pluginStorage.getItem]('json')).toBe('{ "keep": "string" }')
  const values = new Map<string, Uint8Array>()
  vi.spyOn(forageStorage, 'pluginStorageRequest').mockImplementation(async (_namespace, request) => {
    if (request.op === 'set') {
      values.set(request.key, request.value)
      return { success: true }
    }
    if (request.op === 'list') return { entries: [...values.keys()].map(key => ({ key })) }
    if (request.op === 'get') return { value: values.get(request.key) ?? null }
    if (request.op === 'remove') {
      values.delete(request.key)
      return { success: true }
    }
    if (request.op === 'clear') {
      values.clear()
      return { success: true }
    }
    if (request.op === 'import') return { success: true }
    throw new Error('Unexpected plugin storage operation')
  })
  await api[aliases.safeLocalStorage.setItem]('key', 'value')
  expect(await api[aliases.safeLocalStorage.getItem]('key')).toBe('value')
  expect(await api[aliases.safeLocalStorage.key](0)).toBe('key')
  expect(await api[aliases.safeLocalStorage.length]()).toBe(1)
  await loadV3Plugins([])
  expect(pluginRuntime.providers.size).toBe(0)
  expect(pluginRuntime.editinput.size).toBe(0)
  expect(pluginRuntime.chatOutput.size).toBe(0)
  expect(v3ProviderModels).toHaveLength(0)
  expect(bridge.terminate).toHaveBeenCalledOnce()
  expect(DBState.db.plugins[0]).toMatchObject({ version: 2, enabled: true, script: 'old source' })
})

it('keeps the owner and chat menu preferences of a button registered under the same name in both menus', async () => {
  await loadPlugins()
  const api = bridge.apis[0]
  const button = { name: 'Tool', icon: '', iconType: 'none' as const }
  api.registerButton({ ...button, location: 'chat' }, vi.fn())
  const { id } = api.registerButton({ ...button, location: 'hamburger' }, vi.fn())
  const [key] = Object.keys(DBState.db.sidebarMenuPluginOwners!)
  Object.assign(DBState.db, { sidebarMenuHidden: [key], composerMenuHidden: [key] })
  api.unregisterUIPart(id)
  expect(DBState.db.sidebarMenuHidden).toEqual([])
  expect(DBState.db.composerMenuHidden).toEqual([key])
  expect(DBState.db.sidebarMenuPluginOwners).toEqual({ [key]: 'current' })
})

it('removes every provider registration owned by a plugin when it reloads', async () => {
  DBState.db.plugins[0].script = ''
  await loadPlugins()
  const api = bridge.apis[0]
  const provider = async () => ({ success: true, content: 'response' })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  api.addProvider('provider', provider, { model: { name: 'First registration' } })
  api.addProvider('provider', provider, { model: { name: 'Replacement' } })
  expect(v3ProviderModels.map(model => model.name)).toEqual(['Replacement'])
  await reloadV3Plugin(DBState.db.plugins[0])
  expect(pluginRuntime.providers.size).toBe(0)
  expect(v3ProviderModels).toHaveLength(0)
  expect(bridge.terminate).toHaveBeenCalledOnce()
})

describe('database write permissions', () => {
  beforeEach(async () => {
    DBState.db = {
      plugins: [{ name: 'writer', version: '3.0', script: 'writer source', enabled: true }],
      characters: [{ chaId: 'char-a', name: 'Original', chats: [{ id: 'chat-a', message: [] }], chatPage: 0 }],
      modules: [],
      personas: [],
      pluginCustomStorage: {},
      temperature: 0.7,
    } as unknown as typeof DBState.db
    await loadPlugins()
  })

  it('requires separate write consent and skips all denied write APIs', async () => {
    const api = bridge.apis[0]
    expect(await api.requestPluginPermission('db')).toBe(true)
    vi.mocked(alertConfirm).mockResolvedValueOnce(false)
    await api.setDatabaseLite({ temperature: 1.1 })
    const character = { chaId: 'char-a', name: 'Changed', chats: [] } as character
    await api.setDatabase({ temperature: 1.2 })
    await api.setCharacter(character)
    await api.setChar(character)
    await api.setCharacterToIndex(0, character)
    await api.setChatToIndex(0, 0, { id: 'chat-a', message: [{ role: 'user', data: 'injected' }] })
    expect(alertConfirm).toHaveBeenCalledTimes(2)
    expect(DBState.db.temperature).toBe(0.7)
    expect(DBState.db.characters[0].name).toBe('Original')
    expect(DBState.db.characters[0].chats[0].message).toEqual([])
  })

  it('preserves edits made during approval and permits a fresh retry', async () => {
    const api = bridge.apis[0]
    let approve!: (granted: boolean) => void
    const consent = new Promise<boolean>(resolve => {
      approve = resolve
    })
    vi.mocked(alertConfirm).mockReturnValueOnce(consent)
    const writes = Promise.all([
      expect(api.setDatabaseLite({ temperature: 0.7 })).rejects.toThrow('Read the data again and retry'),
      expect(api.setChatToIndex(0, 0, { id: 'chat-a', message: [] })).rejects.toThrow('retry'),
    ])
    await expect.poll(() => vi.mocked(alertConfirm).mock.calls.length).toBe(1)
    DBState.db.temperature = 0.9
    const latestMessages = [{ role: 'char' as const, data: 'Reply during approval' }]
    DBState.db.characters[0].chats[0].message = latestMessages
    approve(true)
    await writes
    expect(DBState.db.temperature).toBe(0.9)
    expect(DBState.db.characters[0].chats[0].message).toEqual(latestMessages)
    await api.setDatabaseLite({ temperature: 1.1 })
    expect(DBState.db.temperature).toBe(1.1)
    expect(alertConfirm).toHaveBeenCalledOnce()
  })
})

it('targets DOM event listeners to their elements and detaches them on remove or plugin unload', async () => {
  DBState.db.plugins.push({ ...DBState.db.plugins[0], name: 'other' })
  await loadPlugins()
  const [api, otherApi] = bridge.apis
  const root = await api.getRootDocument()
  const otherRoot = await otherApi.getRootDocument()
  expect(root).toBeTruthy()
  expect(otherRoot).toBeTruthy()
  expect(alertConfirm).toHaveBeenCalledOnce()
  const body = root.querySelector('body')
  const parent = root.createElement('div')
  const first = root.createElement('div')
  const second = root.createElement('div')
  parent.setClassName('listener-parent')
  first.setClassName('listener-first')
  second.setClassName('listener-second')
  parent.appendChild(first)
  parent.appendChild(second)
  body.appendChild(parent)
  const firstNode = document.querySelector('.listener-first')!
  const secondNode = document.querySelector('.listener-second')!
  const parentListener = vi.fn()
  const firstListener = vi.fn()
  const secondListener = vi.fn()
  const rootListener = vi.fn()
  const scrollListener = vi.fn()
  await parent.addEventListener('click', parentListener)
  const firstListenerId = await first.addEventListener('click', firstListener)
  await second.addEventListener('click', secondListener)
  await root.addEventListener('click', rootListener)
  await root.addEventListener('scroll', scrollListener)
  document.dispatchEvent(new Event('scroll'))
  expect(scrollListener).toHaveBeenCalledOnce()
  second.removeEventListener('click', firstListenerId)
  otherRoot.removeEventListener('click', firstListenerId)
  firstNode.dispatchEvent(new MouseEvent('click', { clientX: 12, altKey: true, button: 1 }))
  expect(firstListener).toHaveBeenCalledExactlyOnceWith({
    type: 'click',
    clientX: 12,
    clientY: 0,
    button: 1,
    buttons: 0,
    altKey: true,
    ctrlKey: false,
    shiftKey: false,
    metaKey: false,
  })
  expect(secondListener).not.toHaveBeenCalled()
  expect(parentListener).not.toHaveBeenCalled()
  expect(rootListener).not.toHaveBeenCalled()
  firstNode.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  expect(firstListener).toHaveBeenCalledTimes(2)
  expect(secondListener).not.toHaveBeenCalled()
  expect(parentListener).toHaveBeenCalledOnce()
  expect(rootListener).toHaveBeenCalledOnce()
  first.removeEventListener('mouseover', firstListenerId, true)
  firstNode.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  expect(firstListener).toHaveBeenCalledTimes(2)
  const unloadListener = vi.fn()
  await second.addEventListener('click', unloadListener)
  secondNode.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  expect(unloadListener).toHaveBeenCalledOnce()
  await loadV3Plugins([])
  secondNode.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  document.dispatchEvent(new Event('scroll'))
  expect(unloadListener).toHaveBeenCalledOnce()
  expect(scrollListener).toHaveBeenCalledOnce()
})

it('keeps decisions across reloads and resets only the installed code', async () => {
  DBState.db.plugins[0].script = 'source A'
  await loadPlugins()
  vi.mocked(alertConfirm).mockResolvedValueOnce(false)
  expect(await bridge.apis.at(-1).getRootDocument()).toBeNull()
  expect(alertConfirm).toHaveBeenCalledOnce()
  await loadPlugins()
  expect(await bridge.apis.at(-1).getRootDocument()).toBeNull()
  expect(alertConfirm).toHaveBeenCalledOnce()
  DBState.db.plugins[0].script = 'source B'
  await loadPlugins()
  expect(await bridge.apis.at(-1).getRootDocument()).toBeTruthy()
  expect(alertConfirm).toHaveBeenCalledTimes(2)
  await resetPluginPermission('current')
  DBState.db.plugins[0].script = 'source A'
  await loadPlugins()
  expect(await bridge.apis.at(-1).getRootDocument()).toBeNull()
  expect(alertConfirm).toHaveBeenCalledTimes(2)
  DBState.db.plugins[0].script = 'source B'
  await loadPlugins()
  expect(await bridge.apis.at(-1).getRootDocument()).toBeTruthy()
  expect(alertConfirm).toHaveBeenCalledTimes(3)
})

it('retains approvals and denials until permissions are reset', async () => {
  await loadPlugins()
  const api = bridge.apis.at(-1)
  const dateNow = vi.spyOn(Date, 'now').mockReturnValue(10_000)
  expect(await api.requestPluginPermission('replacer')).toBe(true)
  expect(alertConfirm).toHaveBeenCalledOnce()
  dateNow.mockReturnValue(10_000 + 3 * 24 * 60 * 60 * 1000 + 1)
  expect(await api.requestPluginPermission('replacer')).toBe(true)
  expect(alertConfirm).toHaveBeenCalledOnce()
  await resetAllPluginPermissions()
  vi.mocked(alertConfirm).mockResolvedValueOnce(false)
  expect(await api.requestPluginPermission('replacer')).toBe(false)
  expect(alertConfirm).toHaveBeenCalledTimes(2)
  expect(await api.requestPluginPermission('replacer')).toBe(false)
  expect(alertConfirm).toHaveBeenCalledTimes(2)
  await resetPluginPermission('current')
  expect(await api.requestPluginPermission('replacer')).toBe(true)
  expect(alertConfirm).toHaveBeenCalledTimes(3)
})

it('binds permission to the script executed by the host before later database edits', async () => {
  DBState.db.plugins[0].script = 'source A'
  const plugin = DBState.db.plugins[0]
  await reloadV3Plugin(plugin)
  const originalHostApi = bridge.apis.at(-1)
  plugin.script = 'source B'
  await originalHostApi.getRootDocument()
  expect(alertConfirm).toHaveBeenCalledOnce()
  await reloadV3Plugin(plugin)
  await bridge.apis.at(-1).getRootDocument()
  expect(alertConfirm).toHaveBeenCalledTimes(2)
})
