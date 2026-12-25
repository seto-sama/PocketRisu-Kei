import type { loreBook, Message } from '../storage/database.svelte.ts'
import { ensureMessageId } from '../storage/messageIdentity.ts'
import { setMessageContent } from '../storage/messageContent.ts'
import { selectedFirstMessage } from './selectedFirstMessage.ts'
import { applyScriptMessageDeletion } from './scriptMessageDeletion.ts'

export type LuaCoreMessage = Partial<Message>
export type LuaCoreChat = { message: LuaCoreMessage[]; fmIndex?: number; note?: string }
export type LuaCoreCharacter = {
  name?: string
  desc?: string
  firstMessage?: string
  alternateGreetings?: string[]
  backgroundHTML?: string
}
export type LuaCoreAdapter = {
  canSetVariable: (accessKey: string) => boolean
  canMutate: (accessKey: string) => boolean
  getChat: () => LuaCoreChat
  getCharacter: () => LuaCoreCharacter
  /** Unset reads 'null' here, unlike CBS (see getChatVarOf). */
  getVar: (key: string) => string
  /** Undefined clears the variable. Returns true when the stored value changed. */
  setVar: (key: string, value: string | undefined) => boolean
  getGlobalVar: (key: string) => string
  stop: () => void
  render: (value: string) => string
  trackMessageWrite?: (message: LuaCoreMessage, added: boolean) => void
  markCharacterMutation?: (field: keyof LuaCoreCharacter, value: string) => void
}
export type LuaApiHandler = (...args: unknown[]) => unknown
export type LuaApiDeclarer = (name: string, handler: LuaApiHandler) => void
export const LUA_EFFECT_API_POLICIES = {
  alertError: 'safe',
  alertNormal: 'safe',
  alertInput: 'safe',
  alertSelect: 'safe',
  alertConfirm: 'safe',
  getTokens: 'safe',
  sleep: 'safe',
  reloadDisplay: 'safe',
  reloadChat: 'safe',
  upsertLocalLoreBook: 'safe',
  similarity: 'lowLevel',
  request: 'lowLevel',
  generateImage: 'lowLevel',
  LLMMain: 'lowLevel',
  simpleLLM: 'lowLevel',
  loadLoreBooksMain: 'lowLevel',
  axLLMMain: 'lowLevel',
  logMain: 'public',
  getCharacterImageMain: 'public',
  getPersonaImageMain: 'public',
  hash: 'public',
  getPersonaName: 'public',
  getPersonaDescription: 'public',
  getLoreBooksMain: 'public',
} as const
export type LuaEffectApiName = keyof typeof LUA_EFFECT_API_POLICIES
export type LuaEffectAdapter = {
  canUseSafeApi: (accessKey: string) => boolean
  canUseLowLevelApi: (accessKey: string) => boolean
  invoke: (name: LuaEffectApiName, args: unknown[]) => unknown
}

function deniedLuaEffectResult(name: LuaEffectApiName): unknown {
  const message = 'Low-level access is disabled'
  switch (name) {
    case 'LLMMain':
    case 'axLLMMain':
      return JSON.stringify({ success: false, result: message })
    case 'simpleLLM':
      return { success: false, result: message }
    case 'request':
      return JSON.stringify({ status: 403, data: message })
    case 'similarity':
      return []
    case 'generateImage':
      return ''
    case 'loadLoreBooksMain':
      return JSON.stringify([])
    default:
      return undefined
  }
}

export function registerLuaEffectApis(declare: LuaApiDeclarer, getAdapter: () => LuaEffectAdapter): void {
  for (const [name, permission] of Object.entries(LUA_EFFECT_API_POLICIES) as [LuaEffectApiName, string][]) {
    declare(name, (...args: unknown[]) => {
      const adapter = getAdapter()
      const accessKey = String(args[0] ?? '')
      const allowed =
        permission === 'public' ||
        (permission === 'safe' && adapter.canUseSafeApi(accessKey)) ||
        (permission === 'lowLevel' && adapter.canUseLowLevelApi(accessKey))
      return allowed ? adapter.invoke(name, args) : deniedLuaEffectResult(name)
    })
  }
}

function normalizeRole(role: unknown): 'user' | 'char' {
  return role === 'user' ? 'user' : 'char'
}

function luaMessageView(message: LuaCoreMessage) {
  return {
    role: message.role,
    data: message.data,
    time: message.time ?? 0,
    chatId: message.chatId,
  }
}
type LuaFullChatEntry = { role?: unknown; data?: unknown; time?: unknown; chatId?: unknown }

// Older scripts rebuild the tables without chatId, so an id-less list keeps matching by position.
function rebuildLuaFullChat(previous: LuaCoreMessage[], entries: unknown[]): LuaCoreMessage[] {
  const isEntry = (entry: unknown): entry is LuaFullChatEntry => !!entry && typeof entry === 'object'
  const matchById = entries.some(entry => isEntry(entry) && typeof entry.chatId === 'string' && entry.chatId !== '')
  const unclaimed = new Map<string, LuaCoreMessage>()
  if (matchById) {
    for (const message of previous) {
      if (message.chatId && !unclaimed.has(message.chatId)) unclaimed.set(message.chatId, message)
    }
  }
  return entries.map((raw, index) => {
    const entry: LuaFullChatEntry = isEntry(raw) ? raw : {}
    let base = previous[index]
    if (matchById) {
      const id = typeof entry.chatId === 'string' ? entry.chatId : ''
      base = unclaimed.get(id)
      unclaimed.delete(id)
    }
    const next: LuaCoreMessage = ensureMessageId({
      ...base,
      role: normalizeRole(entry.role),
      time: typeof entry.time === 'number' ? entry.time : base?.time,
    })
    setMessageContent(next, String(entry.data ?? ''))
    return next
  })
}

// Cached Lua engines must use each invocation's adapter to avoid stale state.
export function registerLuaCoreApis(declare: LuaApiDeclarer, getAdapter: () => LuaCoreAdapter): void {
  declare('getChatVar', (_accessKey, key) => getAdapter().getVar(String(key)))
  // A nil value clears the variable, as upstream does.
  const setLuaVar = (accessKey: unknown, key: unknown, value: unknown) => {
    const adapter = getAdapter()
    return (
      adapter.canSetVariable(String(accessKey)) &&
      adapter.setVar(String(key), value == null ? undefined : String(value))
    )
  }
  declare('setChatVar', (accessKey, key, value) => void setLuaVar(accessKey, key, value))
  // Upstream returns nil, not false, when denied or unchanged.
  declare('setChatVarChanged', (accessKey, key, value) => setLuaVar(accessKey, key, value) || undefined)
  declare('getGlobalVar', (_accessKey, key) => getAdapter().getGlobalVar(String(key)))
  declare('stopChat', accessKey => {
    const adapter = getAdapter()
    if (adapter.canMutate(String(accessKey))) adapter.stop()
  })
  const messageAt = (index: unknown) => getAdapter().getChat().message.at(Number(index))
  declare('getChatMain', (_accessKey, index, asTable) => {
    const message = messageAt(index)
    return luaReadResult(message ? luaMessageView(message) : null, asTable)
  })
  declare('getChatData', (_accessKey, index) => messageAt(index)?.data ?? '')
  declare('getChatRole', (_accessKey, index) => messageAt(index)?.role ?? '')
  declare('getRecentChatsMain', (_accessKey, count, asTable) => {
    const n = Math.floor(Number(count) || 0)
    return luaReadResult(n > 0 ? getAdapter().getChat().message.slice(-n).map(luaMessageView) : [], asTable)
  })
  declare('setChat', (accessKey, index, value) => {
    const adapter = getAdapter()
    if (!adapter.canMutate(String(accessKey))) return
    const message = adapter.getChat().message.at(Number(index))
    if (!message) return
    adapter.trackMessageWrite?.(message, false)
    setMessageContent(message, String(value ?? ''))
  })
  declare('setChatRole', (accessKey, index, role) => {
    const adapter = getAdapter()
    if (!adapter.canMutate(String(accessKey))) return
    const message = adapter.getChat().message.at(Number(index))
    if (!message) return
    adapter.trackMessageWrite?.(message, false)
    message.role = normalizeRole(role)
  })
  declare('cutChat', (accessKey, start, end) => {
    const adapter = getAdapter()
    if (!adapter.canMutate(String(accessKey))) return
    const chat = adapter.getChat()
    applyScriptMessageDeletion(chat, chat.message.slice(Number(start), Number(end)))
  })
  declare('removeChat', (accessKey, index) => {
    const adapter = getAdapter()
    if (adapter.canMutate(String(accessKey))) {
      const chat = adapter.getChat()
      const remaining = [...chat.message]
      remaining.splice(Number(index), 1)
      applyScriptMessageDeletion(chat, remaining)
    }
  })
  function insertMessage(accessKey: unknown, role: unknown, value: unknown, index?: number) {
    const adapter = getAdapter()
    if (!adapter.canMutate(String(accessKey))) return
    const messages = adapter.getChat().message
    const message = ensureMessageId({ role: normalizeRole(role), data: String(value ?? '') })
    adapter.trackMessageWrite?.(message, true)
    messages.splice(index ?? messages.length, 0, message)
  }
  declare('addChat', (accessKey, role, value) => insertMessage(accessKey, role, value))
  declare('insertChat', (accessKey, index, role, value) => insertMessage(accessKey, role, value, Number(index)))
  declare('getChatLength', () => getAdapter().getChat().message.length)
  declare('getFullChatMain', (_accessKey, asTable) => {
    const view = getAdapter().getChat().message.map(luaMessageView)
    return luaReadResult(view, asTable)
  })
  declare('getStateMain', (_accessKey, key) => {
    const value = getAdapter().getVar(String(key))
    return value ? JSON.parse(value, (_key, item) => item ?? undefined) : undefined
  })
  declare('setFullChatMain', (accessKey, value) => {
    const adapter = getAdapter()
    if (!adapter.canMutate(String(accessKey))) return
    const parsed = JSON.parse(String(value))
    if (!Array.isArray(parsed)) return
    const chat = adapter.getChat()
    chat.message = rebuildLuaFullChat(chat.message, parsed)
  })
  declare('cbs', value => getAdapter().render(String(value ?? '')))
  declare('getName', () => getAdapter().getCharacter().name ?? '')
  declare('setName', (accessKey, value) => {
    const adapter = getAdapter()
    if (!adapter.canMutate(String(accessKey))) return
    const normalized = String(value)
    adapter.getCharacter().name = normalized
    adapter.markCharacterMutation?.('name', normalized)
  })
  declare('getDescription', accessKey => {
    const adapter = getAdapter()
    return adapter.canMutate(String(accessKey)) ? (adapter.getCharacter().desc ?? '') : undefined
  })
  declare('setDescription', (accessKey, value) => {
    const adapter = getAdapter()
    if (!adapter.canMutate(String(accessKey))) return
    const normalized = String(value)
    adapter.getCharacter().desc = normalized
    adapter.markCharacterMutation?.('desc', normalized)
  })
  declare('getCharacterFirstMessage', (_, index) => {
    const character = getAdapter().getCharacter()
    if (index == null || index === -1) return character.firstMessage ?? ''
    return typeof index === 'number' ? (character.alternateGreetings?.[index] ?? '') : ''
  })
  declare('setCharacterFirstMessage', (accessKey, value) => {
    const adapter = getAdapter()
    if (!adapter.canMutate(String(accessKey)) || typeof value !== 'string') return false
    adapter.getCharacter().firstMessage = value
    adapter.markCharacterMutation?.('firstMessage', value)
    return true
  })
  declare('getCharacterLastMessage', () => {
    const adapter = getAdapter()
    const chat = adapter.getChat()
    return (
      chat.message.findLast(message => message.role === 'char')?.data ??
      selectedFirstMessage(adapter.getCharacter(), chat.fmIndex)
    )
  })
  declare(
    'getUserLastMessage',
    () =>
      getAdapter()
        .getChat()
        .message.findLast(message => message.role === 'user')?.data ?? '',
  )
  declare('getAuthorsNote', () => getAdapter().getChat().note ?? '')
  declare('getBackgroundEmbedding', accessKey => {
    const adapter = getAdapter()
    return adapter.canMutate(String(accessKey)) ? (adapter.getCharacter().backgroundHTML ?? '') : undefined
  })
  declare('setBackgroundEmbedding', (accessKey, value) => {
    const adapter = getAdapter()
    if (!adapter.canMutate(String(accessKey)) || typeof value !== 'string') return false
    adapter.getCharacter().backgroundHTML = value
    adapter.markCharacterMutation?.('backgroundHTML', value)
    return true
  })
}
type LuaGlobal = { get: (name: string) => LuaApiHandler | undefined }

export type LuaLocalLoreOptions = {
  alwaysActive?: boolean
  insertOrder?: number
  key?: string
  secondKey?: string
  regex?: boolean
}

export function upsertLuaLocalLore(
  chat: { localLore?: loreBook[] },
  name: string,
  content: string,
  options: LuaLocalLoreOptions | undefined,
): void {
  const { alwaysActive = false, insertOrder = 100, key = '', regex = false, secondKey = '' } = options ?? {}
  chat.localLore = (chat.localLore ?? []).filter(book => book.comment !== name)
  chat.localLore.push({
    alwaysActive,
    comment: name,
    content,
    insertorder: insertOrder,
    mode: 'normal',
    key,
    secondkey: secondKey,
    selective: !!secondKey,
    useRegex: regex,
  })
}

export function luaLoreBooksResult(
  sources: { comment: string; content: string }[][],
  search: string,
  render: (content: string) => string,
  asTable: unknown,
) {
  const found = []
  for (const source of sources) {
    for (const book of source) {
      if (book.comment === search) found.push({ ...book, content: render(book.content) })
    }
  }
  return luaReadResult(found, asTable)
}

function luaReadResult(value: unknown, asTable: unknown) {
  return asTable === true ? luaPlainValue(value) : JSON.stringify(value)
}

// Match json.lua's nils and independent copies of shared references.
function luaPlainValue(value: unknown): unknown {
  if (value === null || typeof value === 'function' || typeof value === 'symbol') return undefined
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value !== 'object') return value
  const json = (value as { toJSON?: () => unknown }).toJSON
  if (typeof json === 'function') return luaPlainValue(json.call(value))
  if (Array.isArray(value)) return value.map(luaPlainValue)
  const copy: Record<string, unknown> = {}
  for (const key of Object.keys(value)) copy[key] = luaPlainValue((value as Record<string, unknown>)[key])
  return copy
}

// Lua returns an empty table as an object, but a prompt and these message fields are always lists.
const PROMPT_LIST_FIELDS = ['multimodals', 'attr', 'thoughts']

function luaList(value: unknown): unknown[] | undefined {
  if (Array.isArray(value)) return value
  if (value && typeof value === 'object' && Object.keys(value).length === 0) return []
}

// json.encode accepted only plain data, so a script returning anything else kept the original value.
function assertLuaData(value: unknown): void {
  if (value === undefined || typeof value === 'string' || typeof value === 'boolean') return
  if (typeof value === 'number' && Number.isFinite(value)) return
  const proto = value !== null && typeof value === 'object' ? Object.getPrototypeOf(value) : undefined
  if (proto !== Object.prototype && proto !== Array.prototype) throw new Error('Lua edit result is not plain data')
  for (const item of Object.values(value as object)) assertLuaData(item)
}

function luaPromptResult(value: unknown): unknown {
  const prompt = luaList(value)
  if (!prompt) throw new Error('Lua editRequest must return a list of messages')
  for (const message of prompt) {
    if (!message || typeof message !== 'object') continue
    const fields = message as Record<string, unknown>
    for (const field of PROMPT_LIST_FIELDS) {
      if (fields[field] === undefined) continue
      const list = luaList(fields[field])
      if (!list) throw new Error(`Lua editRequest returned a non-list ${field}`)
      fields[field] = list
    }
  }
  return prompt
}

const LUA_EDIT_MODES = new Set(['editRequest', 'editDisplay', 'editInput', 'editOutput'])
const listenerModes = new Map<string, Set<string>>()

export function luaMayListenForEditMode(code: string, mode: string): boolean {
  let modes = listenerModes.get(code)
  if (!modes) {
    if (listenerModes.size >= 64) listenerModes.clear()
    modes = scanEditModes(code)
    listenerModes.set(code, modes)
  }
  return modes.has(mode)
}

function scanEditModes(code: string): Set<string> {
  const modes = new Set<string>()
  if (!/\blistenEdit\b/.test(code)) return modes
  const listenerPattern = /\blistenEdit\s*\(\s*([^,\r\n)]+)/g
  for (const match of code.matchAll(listenerPattern)) {
    const literal = match[1].trim().match(/^(['"])(.*?)\1$/)
    if (!literal) return LUA_EDIT_MODES
    modes.add(literal[2])
  }
  // An aliased listener can register any mode.
  return modes.size ? modes : LUA_EDIT_MODES
}

export async function invokeLuaMode(
  global: LuaGlobal,
  mode: string,
  accessKey: string,
  data: unknown,
  meta: unknown,
): Promise<{ result: unknown; data: unknown }> {
  if (LUA_EDIT_MODES.has(mode)) {
    const hasListener = global.get('hasEditListener')
    if (hasListener && !(await hasListener(mode))) return { result: undefined, data }
    const listener = global.get('callListenMain')
    if (!listener) return { result: undefined, data }
    const result = await listener(mode, accessKey, luaPlainValue(data), luaPlainValue(meta))
    assertLuaData(result)
    const nextData = mode === 'editRequest' ? luaPromptResult(result) : result
    return { result: nextData, data: nextData }
  }
  const callbackName =
    mode === 'input' ? 'onInput' : mode === 'output' ? 'onOutput' : mode === 'start' ? 'onStart' : mode
  const callback = global.get(callbackName)
  if (!callback) return { result: undefined, data }
  const result =
    mode === 'onFormSubmit'
      ? await callback(accessKey, data, JSON.stringify(meta))
      : mode === 'onButtonClick'
        ? await callback(accessKey, data)
        : await callback(accessKey)
  return { result, data }
}
