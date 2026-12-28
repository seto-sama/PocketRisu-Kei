// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import { language } from 'src/lang'
import PluginSettings from 'src/lib/Setting/Pages/PluginSettings.svelte'
import type { character, Chat } from '../../storage/chatTypes'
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
    terminate = bridge.terminate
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
vi.mock(import('src/ts/storage/databaseSave.svelte'), async importOriginal => ({
  ...(await importOriginal()),
  requestImmediateSave: vi.fn(),
}))
vi.mock(import('src/ts/network/globalFetch'), async importOriginal => ({
  ...(await importOriginal()),
  globalFetch: vi.fn(),
}))
vi.mock('src/ts/log', () => ({ addLog: vi.fn() }))
vi.mock('src/ts/alert.svelte', async importOriginal => {
  const actual = await importOriginal<typeof import('src/ts/alert.svelte')>()
  return { ...actual, alertConfirm: vi.fn(async () => true), alertNormalWait: vi.fn(async () => {}) }
})
vi.mock('src/ts/storage/persistentKv', async importOriginal => {
  const actual = await importOriginal<typeof import('src/ts/storage/persistentKv')>()
  return {
    ...actual,
    readPersistentJson: vi.fn(async () => null),
    readPersistentJsonBatch: vi.fn(async () => new Map()),
    writePersistentJson: vi.fn(async () => {}),
  }
})

import { DBState, selectCharacter } from '../../stores.svelte'
import { getChatPage, setChatPage } from '../../storage/chatSelection.svelte'
import { loadPlugins } from '../plugins.svelte'
import * as request from '../../process/request/request'
import { hypaVectorCache } from '../../process/memory/hypamemory'
import { type PluginProviderArgument, pluginProviderRequestContextKey, pluginRuntime } from '../pluginRuntime'
import { editPluginPermissions, loadV3Plugins, reloadV3Plugin, resetAllPluginPermissions } from './v3.svelte'
import { v3ProviderModels } from './providerModels.svelte'
import { forageStorage } from '../../storage/client'
import { writePersistentJson } from '../../storage/persistentKv'
import { cloneStoredValue } from '../../storage/cloneStoredValue'
import { discardAllChatWorkingCopies, isChatWorkingCopyDirty } from '../../storage/chatWorkingCopy'
import { alertConfirm } from 'src/ts/alert.svelte'
import { globalFetch } from 'src/ts/network/globalFetch'
import { requestImmediateSave } from 'src/ts/storage/databaseSave.svelte'
import { dismissPluginOverlay } from './dismiss'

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
  selectCharacter(-1)
  document.body.replaceChildren()
  localStorage.clear()
  discardAllChatWorkingCopies()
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
    value: { chatId: 'host-owned-context' },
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

describe('embedding search', () => {
  const vectors: Record<string, number[]> = { near: [1, 0], far: [0, 1], query: [1, 0] }
  const embedded: string[] = []

  beforeEach(async () => {
    hypaVectorCache.clear()
    embedded.length = 0
    DBState.db.hypaModel = 'openai3small'
    DBState.db.supaMemoryKey = 'test'
    vi.mocked(globalFetch).mockImplementation(async (_, { body }) => {
      const { input } = body as { input: string | string[] }
      const texts = [input].flat()
      embedded.push(...texts)
      return { ok: true, status: 200, headers: {}, data: { data: texts.map(text => ({ embedding: vectors[text] })) } }
    })
    await loadPlugins()
  })

  it('returns each document once, most similar first', async () => {
    const results = await bridge.apis[0].similaritySearchScored('query', ['far', 'near', 'far'])
    expect(results).toEqual([
      ['near', 1],
      ['far', 0],
    ])
  })

  it('indexes a text once when it is added concurrently and recovers from a failed addition', async () => {
    const index = await bridge.apis[0].createEmbeddingIndex()
    vi.mocked(globalFetch).mockRejectedValueOnce(new Error('Embedding failed'))
    await expect(index.addText(['near'])).rejects.toThrow('Embedding failed')
    await Promise.all([index.addText(['near']), index.addText(['near', 'far'])])
    expect(embedded.sort()).toEqual(['far', 'near'])
    expect(await index.similaritySearchScored('query')).toEqual([
      ['near', 1],
      ['far', 0],
    ])
  })

  it('embeds nothing without permission or for malformed input', async () => {
    const api = bridge.apis[0]
    await expect(api.similaritySearchScored(null, ['near'])).rejects.toThrow('query')
    await expect(api.similaritySearchScored('query', 'near' as never)).rejects.toThrow('array of strings')
    vi.mocked(alertConfirm).mockResolvedValueOnce(false)
    expect(await api.similaritySearchScored('query', ['near'])).toEqual([])
    expect(await api.createEmbeddingIndex()).toBeNull()
    expect(globalFetch).not.toHaveBeenCalled()
  })
})

it('passes the abort signal of a plugin request to the model', async () => {
  await loadPlugins()
  const controller = new AbortController()
  vi.spyOn(request, 'requestChatDataMain').mockImplementation(async (_, _mode, signal) => {
    controller.abort()
    signal.throwIfAborted()
    return { type: 'success', result: 'ok' }
  })
  const messages = [{ role: 'user' as const, content: 'Synthetic' }]
  await expect(
    bridge.apis[0].runLLMModel({ mode: 'model', messages, abortSignal: controller.signal }),
  ).rejects.toMatchObject({ name: 'AbortError' })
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
    expect(await api.patchDatabase([{ op: 'replace', path: ['temperature'], value: 1.3 }])).toBe(false)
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

describe('partial database access', () => {
  const chat = (id: string, fields = {}) => ({ id, name: id, message: [], note: '', localLore: [], ...fields })
  const loadedChat = () => chat('loaded', { message: [{ chatId: 'm', role: 'user', data: 'hi' }] })

  beforeEach(async () => {
    DBState.db = {
      plugins: [{ name: 'writer', version: '3.0', script: 'writer source', enabled: true }],
      characters: [
        {
          chaId: 'char-a',
          name: 'A',
          desc: 'long',
          chats: [loadedChat(), chat('unloaded', { _placeholder: true })],
        },
        { chaId: 'char-b', name: 'B', chats: [] },
      ],
      modules: [{ id: 'module-a', name: 'Module', lorebook: [{ key: 'k' }] }],
      personas: [],
      pluginCustomStorage: { other: 'kept' },
      allowedLocalUrls: [],
      temperature: 70,
    } as unknown as typeof DBState.db
    await loadPlugins()
    await bridge.apis[0].requestPluginPermission('dbWrite')
  })

  it.each(['setDatabase', 'setDatabaseLite'] as const)(
    'filters fields and protects partial keys on %s',
    async write => {
      const api = bridge.apis[0]
      const before = cloneStoredValue(DBState.db.characters)
      const db = await api.getDatabase(['characters', 'modules', 'temperature'], {
        include: { characters: ['name'] },
        exclude: { modules: ['id', 'lorebook'], characters: ['name'] },
      })
      expect(db).toEqual({
        characters: [
          { chaId: 'char-a', name: 'A' },
          { chaId: 'char-b', name: 'B' },
        ],
        modules: [{ id: 'module-a', name: 'Module' }],
        temperature: 70,
        __partialKeys: ['characters', 'modules'],
      })
      const allowedLocalUrls = ['http://localhost:8200']
      await api[write]({ ...db, temperature: 80, allowedLocalUrls })
      expect(DBState.db.allowedLocalUrls).toEqual([])
      expect(cloneStoredValue(DBState.db.characters)).toEqual(before)
      expect(DBState.db.modules[0].lorebook).toHaveLength(1)
      expect(DBState.db.temperature).toBe(80)
      expect(DBState.db.pluginCustomStorage).toEqual({ other: 'kept', allowedLocalUrls })
    },
  )

  it.each([
    { exlude: { characters: ['chats'] } },
    { exclude: { charcters: ['chats'] } },
    { exclude: { characters: 'chats' } },
  ])('rejects %j before prompting for read access', async options => {
    vi.mocked(alertConfirm).mockClear()
    await expect(bridge.apis[0].getDatabase('all', options)).rejects.toThrow()
    expect(alertConfirm).not.toHaveBeenCalled()
  })

  it('writes single values in place and leaves the rest untouched', async () => {
    const character = DBState.db.characters[0]
    const applied = await bridge.apis[0].patchDatabase([
      { op: 'replace', path: ['characters', 0, 'name'], value: 'Renamed' },
      { op: 'test', path: ['characters', 0, 'name'], value: 'A' },
      { op: 'test', path: ['characters', 0, 'chatPage'], value: 0 },
      { op: 'test', path: ['characters', 0, 'missing'], value: undefined },
      { op: 'replace', path: ['characters', 0, 'chats', 1, 'name'], value: 'Renamed chat' },
      { op: 'replace', path: ['pluginCustomStorage', 'mine'], value: { a: 1 } },
      { op: 'replace', path: ['modules'], value: [{ name: 'No id' }] },
    ])
    expect(applied).toBe(true)
    expect(DBState.db.characters[0]).toBe(character)
    expect(character).toMatchObject({ name: 'Renamed', desc: 'long' })
    expect(character.chats[1]).toMatchObject({ name: 'Renamed chat', _placeholder: true })
    expect(DBState.db.pluginCustomStorage).toEqual({ other: 'kept', mine: { a: 1 } })
    expect(DBState.db.modules).toMatchObject([{ id: expect.any(String), name: 'No id' }])
  })

  it('saves written characters even when they are not open', async () => {
    const api = bridge.apis[0]
    await api.patchDatabase([{ op: 'replace', path: ['characters', 1, 'name'], value: 'Patched' }])
    expect(requestImmediateSave).toHaveBeenLastCalledWith({ characterIds: ['char-b'] })
    vi.mocked(requestImmediateSave).mockClear()
    await api.setCharacterToIndex(1, { ...(await api.getCharacterFromIndex(1)), name: 'Set by index' })
    expect(requestImmediateSave).toHaveBeenLastCalledWith({ characterIds: ['char-b'] })
    for (const write of [api.setDatabaseLite, api.setDatabase]) {
      vi.mocked(requestImmediateSave).mockClear()
      await write(await api.getDatabase(['characters']))
      expect(requestImmediateSave).toHaveBeenCalledWith({ characterIds: ['char-a', 'char-b'] })
    }
    vi.mocked(requestImmediateSave).mockClear()
    await api.setDatabase({ temperature: 1 })
    expect(requestImmediateSave).not.toHaveBeenCalled()
  })

  it.each(['setChar', 'setDatabase'] as const)(
    'keeps a new chat without an ID selected after %s, even when chats are reordered',
    async write => {
      const api = bridge.apis[0]
      selectCharacter(0)
      setChatPage(DBState.db.characters[0], 0)
      const { characters } = await api.getDatabase(['characters'])
      const written = write === 'setChar' ? await api.getChar() : characters[0]
      written.chats.push({ name: 'added', message: [] } as Chat)
      Object.assign(written, { chatPage: 2 })
      await (write === 'setChar' ? api.setChar(written) : api[write]({ characters }))
      const [character] = DBState.db.characters
      expect(character.chats[getChatPage(character)].name).toBe('added')
      character.chats = character.chats.toReversed()
      expect(character.chats[getChatPage(character)].name).toBe('added')
    },
  )

  it('keeps the open chat when a write is rejected', async () => {
    const api = bridge.apis[0]
    setChatPage(DBState.db.characters[0], 0)
    const { characters } = await api.getDatabase(['characters'])
    Object.assign(characters[0], { chatPage: 1 })
    const modules = [{ id: 'm' }, { id: 'm' }]
    await expect(api.setDatabaseLite({ characters, modules })).rejects.toThrow('Duplicate entity ID')
    expect(getChatPage(DBState.db.characters[0])).toBe(0)
  })

  it('completes chats written by character index', async () => {
    await bridge.apis[0].setCharacterToIndex(1, {
      chaId: 'char-b',
      chats: [{ message: [{ role: 'user', data: 'hi' }] }],
    } as character)
    expect(DBState.db.characters[1].chats).toMatchObject([
      { id: expect.any(String), localLore: [], message: [{ chatId: expect.any(String) }] },
    ])
  })

  it('marks a chat for saving only when its messages change', async () => {
    const api = bridge.apis[0]
    await api.patchDatabase([{ op: 'replace', path: ['characters', 0, 'chats', 0, 'name'], value: 'Renamed' }])
    expect(isChatWorkingCopyDirty('char-a', 'loaded')).toBe(false)
    await api.patchDatabase([
      { op: 'replace', path: ['characters', 0, 'chats', 0, 'message', 0, 'data'], value: 'edited' },
    ])
    expect(isChatWorkingCopyDirty('char-a', 'loaded')).toBe(true)
  })

  it.each([
    { op: 'test', path: ['temperature'], value: 1 },
    { op: 'replace', path: ['characters', 9, 'name'], value: 'x' },
    { op: 'replace', path: ['characters', 2], value: {} },
    { op: 'replace', path: ['characters', 0, 'toString'], value: 'x' },
    { op: 'replace', path: ['language'], value: 'x' },
    { op: 'replace', path: ['allowedLocalUrls'], value: ['http://localhost:8200'] },
    { op: 'replace', path: ['plugins', 0, 'script'], value: 'x' },
    { op: 'replace', path: ['temperature'] },
    { op: 'replace', path: ['modules'], value: [{ id: 'm' }, { id: 'm' }] },
    { op: 'replace', path: ['characters', 1, 'chaId'], value: 'char-a' },
    { op: 'replace', path: ['characters', 0, 'chats', 1, 'message'], value: [{ role: 'user', data: 'x' }] },
    { op: 'replace', path: ['characters', 0, 'chats', 1, 'id'], value: 'x' },
    { op: 'replace', path: ['characters', 0, 'chats', 0], value: chat('loaded', { _placeholder: true }) },
    { op: 'replace', path: ['characters', 0, 'chats', 1], value: chat('unloaded') },
  ])('rejects %j without applying any part of the patch', async operation => {
    const before = cloneStoredValue(DBState.db)
    const patch = [
      { op: 'replace', path: ['characters', 0, 'name'], value: 'x' },
      { op: 'replace', path: ['pluginCustomStorage', 'new'], value: 'x' },
      operation,
    ]
    await expect(bridge.apis[0].patchDatabase(patch)).rejects.toThrow()
    expect(requestImmediateSave).not.toHaveBeenCalled()
    expect(cloneStoredValue(DBState.db)).toEqual(before)
  })

  it('needs read consent only for patches with a test', async () => {
    vi.mocked(alertConfirm).mockResolvedValueOnce(false)
    const api = bridge.apis[0]
    const write = { op: 'replace', path: ['temperature'], value: 1 }
    expect(await api.patchDatabase([{ op: 'test', path: ['temperature'], value: 70 }, write])).toBe(false)
    expect(DBState.db.temperature).toBe(70)
    expect(await api.patchDatabase([write])).toBe(true)
    expect(DBState.db.temperature).toBe(1)
  })
})

it('collapses only visible plugin widgets, starting with the highest layer', async () => {
  await loadPlugins()
  const root = await bridge.apis[0].getRootDocument()
  const body = root.querySelector('body')
  const widget = async (layer: number, label: string) => {
    const panel = root.createElement('section')
    panel.setStyleAttribute(`position:fixed;z-index:${layer}`)
    const button = root.createElement('button')
    button.setTextContent(label)
    const close = vi.fn(() => panel.setStyle('display', 'none'))
    await button.addEventListener('click', close)
    panel.appendChild(button)
    body.appendChild(panel)
    return close
  }
  const top = await widget(3, '×')
  const bottom = await widget(1, '접기')
  const launcher = await widget(4, 'Open')
  expect(dismissPluginOverlay()).toBe(true)
  expect(top).toHaveBeenCalledOnce()
  expect(bottom).not.toHaveBeenCalled()
  expect(dismissPluginOverlay()).toBe(true)
  expect(bottom).toHaveBeenCalledOnce()
  expect(dismissPluginOverlay()).toBe(false)
  expect(launcher).not.toHaveBeenCalled()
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
  const [parent, first, second] = ['parent', 'first', 'second'].map(name => {
    const element = root.createElement('div')
    element.setClassName(`listener-${name}`)
    return element
  })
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

it('edits and preapproves permissions through the shield', async ({ onTestFinished }) => {
  DBState.db.plugins[0].arguments = {}
  DBState.db.plugins[0].script = 'risuai.createEmbeddingIndex()'
  await loadPlugins()
  const api = bridge.apis[0]
  await api.requestPluginPermission('db')
  vi.mocked(alertConfirm).mockResolvedValueOnce(false)
  await api.requestPluginPermission('dbWrite')
  await api.requestPluginPermission('mainDom')

  const component = mount(PluginSettings, { target: document.body, props: { embedded: true } })
  onTestFinished(() => unmount(component))
  await tick()
  document.querySelector<HTMLButtonElement>(`[aria-label="${language.managePluginPermissions}"]`).click()
  const dialog = await vi.waitUntil(() => document.querySelector('[role="dialog"]'))
  const buttons = [...dialog.querySelectorAll('button')]
  const button = (label: string) => buttons.find(button => button.textContent.trim() === label)
  const labels = language.pluginPermissionLabels
  const states = () =>
    [labels.db, labels.dbWrite, labels.embedding].map(label => button(label).getAttribute('aria-checked'))
  expect(states()).toEqual(['true', 'false', 'mixed'])
  expect(button(labels.sendChat)).toBeUndefined()
  const save = button(language.save)
  expect(save.disabled).toBe(true)
  button(labels.mainDom).click()
  button(labels.db).click()
  button(labels.embedding).click()
  await tick()
  expect(states()).toEqual(['mixed', 'false', 'false'])
  button(labels.db).click()
  button(labels.dbWrite).click()
  button(labels.embedding).click()
  await tick()
  expect(states()).toEqual(['false', 'true', 'true'])
  save.click()
  await vi.waitFor(() => expect(bridge.terminate).toHaveBeenCalledOnce())
  const restarted = bridge.apis.at(-1)
  expect(await restarted.requestPluginPermission('db')).toBe(false)
  expect(await restarted.requestPluginPermission('dbWrite')).toBe(true)
  expect(await restarted.requestPluginPermission('embedding')).toBe(true)
  expect(alertConfirm).toHaveBeenCalledTimes(3)
  await restarted.requestPluginPermission('mainDom')
  await restarted.requestPluginPermission('inlay')
  expect(alertConfirm).toHaveBeenCalledTimes(5)
})

it('adds and revokes local URLs in plugin settings', async ({ onTestFinished }) => {
  DBState.db.allowedLocalUrls = []
  DBState.db.plugins = []
  const component = mount(PluginSettings, { target: document.body, props: { embedded: true } })
  onTestFinished(() => unmount(component))
  await tick()
  document.querySelector<HTMLButtonElement>(`button[aria-label="${language.allowedLocalUrls}"]`).click()
  const dialog = await vi.waitUntil(() => document.querySelector('[role="dialog"]'))
  const input = dialog.querySelector('input')
  const add = dialog.querySelector<HTMLButtonElement>('button[type="submit"]')
  const enter = async (value: string) => {
    input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await tick()
  }
  const url = 'http://localhost:*/api'
  await enter(url + '?key=1')
  expect(input.getAttribute('aria-invalid')).toBe('false')
  add.click()
  await tick()
  expect(dialog.textContent).toContain(language.invalidLocalUrl)
  expect(DBState.db.allowedLocalUrls).toEqual([])
  await enter(url + '/')
  expect(dialog.textContent).toContain(language.allLocalPortsWarning)
  add.click()
  await tick()
  expect(DBState.db.allowedLocalUrls).toEqual([url])
  await enter(url)
  add.click()
  await tick()
  expect(dialog.textContent).toContain(language.duplicateLocalUrl)
  expect(DBState.db.allowedLocalUrls).toEqual([url])
  dialog.querySelector<HTMLButtonElement>(`[aria-label="${language.remove} ${url}"]`).click()
  expect(DBState.db.allowedLocalUrls).toEqual([])
  add.click()
  await tick()
  expect(DBState.db.allowedLocalUrls).toEqual([url])
  expect(dialog.textContent).not.toContain(language.duplicateLocalUrl)
  expect(requestImmediateSave).toHaveBeenCalledTimes(3)
})

it('preapproves a disabled plugin without starting it or applying a failed save', async () => {
  const plugin = DBState.db.plugins[0]
  plugin.enabled = false
  plugin.script = 'risuai.setDatabase({})'
  const editor = await editPluginPermissions(plugin)
  const write = editor.decisions.find(row => row.permission === 'dbWrite')
  write.granted = true
  vi.mocked(writePersistentJson).mockRejectedValueOnce(new Error('Storage unavailable'))
  await expect(editor.save([write])).rejects.toThrow('Storage unavailable')
  expect((await editPluginPermissions(plugin)).decisions.every(row => row.granted === undefined)).toBe(true)
  await editor.save([write])
  expect(bridge.scripts).toHaveLength(0)

  plugin.enabled = true
  await loadPlugins()
  expect(await bridge.apis[0].requestPluginPermission('dbWrite')).toBe(true)
  expect(alertConfirm).not.toHaveBeenCalled()
})

it('keeps decisions across reloads and resets only the installed code', async () => {
  const plugin = DBState.db.plugins[0]
  const opensDom = async (script: string) => {
    plugin.script = script
    await loadPlugins()
    return !!(await bridge.apis.at(-1).getRootDocument())
  }
  vi.mocked(alertConfirm).mockResolvedValueOnce(false)
  expect(await opensDom('source A')).toBe(false)
  expect(await opensDom('source A')).toBe(false)
  expect(alertConfirm).toHaveBeenCalledOnce()
  expect(await opensDom('source B')).toBe(true)
  expect(await opensDom('source B')).toBe(true)
  expect(alertConfirm).toHaveBeenCalledTimes(2)
  await (await editPluginPermissions(plugin)).save()
  expect(await opensDom('source A')).toBe(false)
  expect(alertConfirm).toHaveBeenCalledTimes(2)
  expect(await opensDom('source B')).toBe(true)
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
