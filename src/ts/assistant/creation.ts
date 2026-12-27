import { ToolError } from './toolError'
import { createBlankChat } from '../../../shared/characterDefaults.mjs'
import { importChatTool } from '../../../shared/assistantTool.mjs'
import { moveToTrash } from '../characterTrash'
import { createEntityId } from '../id'
import { setModuleScope } from '../process/moduleSelection'
import { activeRegexScriptTypes } from '../process/regexScriptCore'
import { splitRegexScriptTypes } from '../process/regexScriptGroups'
import type { RisuModule } from '../process/modules'
import type { triggerscript } from '../process/triggerTypes'
import type { character, Chat, customscript, loreBook, RisuPersona } from '../storage/database.svelte'
import { cloneStoredValue } from '../storage/cloneStoredValue'
import { bind, hashOf, pending, type ChangeEnv, type ProposalEnv } from './proposals'
import { loadRoom } from './context'
import { isBusy, isLoaded, loadedRoom } from './room'
import type { ToolArgs } from './types'

type Raw = Record<string, unknown>
type Text = (value: unknown) => string

const regexTypes: string[] = [...activeRegexScriptTypes, 'disabled']
export const knownRegexType = (value: string) => value.split(',').every(type => regexTypes.includes(type))

export function parseRegexType(value: unknown) {
  const type = String(value).replace(/\s/g, '')
  if (!knownRegexType(type) || /,disabled|disabled,/.test(type)) {
    throw new ToolError('type is disabled, or one or more of ' + activeRegexScriptTypes.join(','))
  }
  return regexTypes.filter(item => type.split(',').includes(item)).join(',')
}

// Lore activation rewrites this cache on every request, which is not an edit.
export const contents = (item: unknown) =>
  JSON.stringify(item, (key, value) => (key === 'loreCache' ? undefined : value))

export function itemObject(value: unknown): Raw {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ToolError('Expected a JSON object')
  return value as Raw
}

function lore(raw: Raw, text: Text = value => String(value ?? '')): loreBook {
  const order = Number(raw.insertorder ?? 100)
  if (!Number.isSafeInteger(order)) throw new ToolError('Invalid insertorder')
  return {
    key: text(raw.key),
    secondkey: text(raw.secondkey),
    comment: text(raw.comment),
    content: text(raw.content),
    mode: 'normal',
    insertorder: order,
    alwaysActive: raw.alwaysActive === true,
    selective: raw.selective === true,
    useRegex: raw.useRegex === true,
  }
}

function regex(raw: Raw, text: Text): customscript {
  const flag = text(raw.flag)
  return {
    comment: text(raw.comment),
    in: text(raw.in),
    out: text(raw.out),
    type: parseRegexType(raw.type),
    flag,
    ableFlag: !!flag,
  }
}

function trigger(code: string, comment = ''): triggerscript {
  return { comment, type: 'start', conditions: [], effect: [{ type: 'triggerlua', code }] }
}

export function newItem(kind: string, raw: Raw, text: Text) {
  switch (kind) {
    case 'regex':
      return regex(raw, text)
    case 'trigger':
      return trigger(text(raw.code), text(raw.comment))
    case 'greeting':
      return text(raw.text)
    case 'persona':
      return {
        id: createEntityId(),
        name: text(raw.name) || 'New Persona',
        icon: '',
        personaPrompt: text(raw.prompt),
        note: text(raw.note),
      } satisfies RisuPersona
    case 'lorebook':
    case 'local_lorebook':
      return lore(raw, text)
    default:
      throw new ToolError('Unknown kind')
  }
}

function list<T>(raw: unknown, build: (item: Raw) => T): T[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) throw new ToolError('Expected an array')
  return raw.map(item => build(itemObject(item)))
}

export function createProposal(kind: 'character' | 'module' | 'chat', raw: Raw, text: Text, env: ChangeEnv) {
  const name = text(raw.name).trim()
  if (!name) throw new ToolError('A name is required')
  if (kind === 'chat') return createRoom(env, name, raw, text)
  const lorebook = list(raw.lorebook, item => lore(item, text))
  const scripts = list(raw.regex, item => regex(item, text)).flatMap(splitRegexScriptTypes)
  const code = text(raw.lua)
  const customModuleToggle = text(raw.customModuleToggle)
  if (kind === 'module') {
    const module: RisuModule = {
      id: createEntityId(),
      name,
      description: text(raw.description),
      namespace: text(raw.namespace),
      backgroundEmbedding: text(raw.backgroundEmbedding),
      customModuleToggle,
      lorebook,
      regex: scripts,
      trigger: code ? [trigger(code)] : [],
    }
    const enable = raw.enableInChat === true
    return {
      after: JSON.stringify({ ...module, enableInChat: enable }, null, 2),
      ...bindModule(env, { type: 'module', module, enable }),
    }
  }
  const fields: Partial<character> = {
    name,
    desc: text(raw.desc),
    firstMessage: text(raw.firstMessage),
    personality: text(raw.personality),
    scenario: text(raw.scenario),
    exampleMessage: text(raw.exampleMessage),
    systemPrompt: text(raw.systemPrompt),
    defaultVariables: text(raw.defaultVariables),
    backgroundHTML: text(raw.backgroundHTML),
    backgroundCSS: text(raw.backgroundCSS),
    customModuleToggle,
    globalLore: lorebook,
    customscript: scripts,
  }
  if (code) fields.triggerscript = [trigger(code)]
  if (raw.alternateGreetings !== undefined) {
    if (!Array.isArray(raw.alternateGreetings)) throw new ToolError('Expected alternateGreetings array')
    fields.alternateGreetings = raw.alternateGreetings.map(text)
  }
  return {
    after: JSON.stringify(fields, null, 2),
    ...bindCharacter(env, { type: 'character', fields, undoLost: true }),
  }
}

type ModuleChange = { type: 'module'; module: RisuModule; enable: boolean }

export function bindModule({ context, dirty }: ChangeEnv, change: ModuleChange) {
  const { module, enable } = change
  const { id } = module
  return bind(
    change,
    () => {
      const { db, chat, card } = context()
      if (enable && isBusy(chat)) return false
      if (db.modules.some(m => m.id === id)) return false
      db.modules.push(cloneStoredValue(module))
      if (enable) {
        dirty(card.chaId, chat.id)
        setModuleScope(card, chat, id, 'chat')
      }
      return true
    },
    async () => {
      const { deleteModuleWithUndo } = await import('../settingsUndo')
      const { db, chat, card } = context()
      if (contents(db.modules.find(m => m.id === id)) !== contents(module)) return false
      if (enable && (isBusy(chat) || !chat.modules?.includes(id))) return false
      if (db.enabledModules.includes(id) || db.moduleModelBindings?.[id]) return false
      if (Object.values(db.personaEnabledModules ?? {}).some(ids => ids.includes(id))) return false
      if (
        db.characters.some(
          owner =>
            owner.modules?.includes(id) ||
            owner.chats.some(room => (!enable || room !== chat) && room.modules?.includes(id)),
        )
      ) {
        return false
      }
      if (enable) dirty(card.chaId, chat.id)
      deleteModuleWithUndo(id)
      return true
    },
  )
}

// The card or room a change made, and its contents then. Loading either again alters them, so it is not saved.
type Created = { id: string; hash: string }

type CharacterChange = { type: 'character'; fields: Partial<character>; undoLost: true }

export function bindCharacter({ context }: ChangeEnv, change: CharacterChange) {
  let created: Created
  return bind(
    change,
    async () => {
      const { createBlankChar } = await import('../blankCharacter')
      const { checkCharOrder } = await import('../globalApi.svelte')
      const card = Object.assign(createBlankChar(), cloneStoredValue(change.fields))
      context().db.characters.push(card)
      checkCharOrder()
      created = { id: card.chaId, hash: hashOf(card) }
      return true
    },
    async () => {
      const { checkCharOrder } = await import('../globalApi.svelte')
      const { requestImmediateSave } = await import('../storage/databaseSave.svelte')
      const { db } = context()
      const card = db.characters.find(item => item.chaId === created.id)
      if (!card || hashOf(card) !== created.hash) return false
      moveToTrash(db.characterOrder, card)
      checkCharOrder()
      // The new card is not open, so its trash mark is not tracked for saving.
      void requestImmediateSave({ characterIds: [created.id] })
      return true
    },
  )
}

export async function importRoom(env: ProposalEnv, { source, fields }: ToolArgs) {
  const { context, reviewed, propose } = env
  const { card, chat } = context()
  const id = reviewed.roomIds?.[Number(source)]
  if (!id || !isLoaded(chat) || chat.id === id) throw new ToolError('Read rooms and choose another room')
  const allowed = importChatTool.parameters.properties.fields.items.enum
  if (!Array.isArray(fields) || !fields.length || fields.some(key => !allowed.includes(key))) {
    throw new ToolError('Choose which room fields to replace')
  }
  await loadRoom({ characterId: card.chaId, roomId: id })
  const origin = card.chats.find(room => room.id === id)
  if (isBusy(origin) || context().chat !== chat) throw new ToolError('Source unavailable')
  const keys = fields as (keyof Chat)[]
  const previous = pickFields(chat, keys)
  const incoming = pickFields(origin, keys)
  propose({
    kind: 'edit',
    target: 'chat.import',
    before: JSON.stringify({ room: chat.name, ...JSON.parse(previous) }, null, 2),
    after: JSON.stringify({ from: origin.name, ...JSON.parse(incoming) }, null, 2),
    ...bindImport(env, { type: 'import', sourceId: id, keys, previous, incoming }),
  })
  return pending
}

const pickFields = (room: Chat, keys: (keyof Chat)[]) =>
  JSON.stringify(Object.fromEntries(keys.map(key => [key, room[key]])))

// The chosen fields of both rooms, as JSON.
type ImportChange = {
  type: 'import'
  sourceId: string
  keys: (keyof Chat)[]
  previous: string
  incoming: string
}

export function bindImport({ context, dirty }: ChangeEnv, change: ImportChange) {
  const { sourceId, keys, previous, incoming } = change
  const swap = (expected: string, next: string) => {
    const { card, chat } = context()
    if (isBusy(chat) || pickFields(chat, keys) !== expected) return false
    dirty(card.chaId, chat.id)
    const values = JSON.parse(next)
    Object.assign(chat, Object.fromEntries(keys.map(key => [key, values[key]])))
    return true
  }
  return bind(
    change,
    async () => {
      const { card } = context()
      await loadRoom({ characterId: card.chaId, roomId: sourceId })
      const origin = card.chats.find(room => room.id === sourceId)
      return !isBusy(origin) && pickFields(origin, keys) === incoming && swap(previous, incoming)
    },
    () => swap(incoming, previous),
  )
}

function createRoom(env: ChangeEnv, name: string, raw: Raw, text: Text) {
  const source = loadedRoom(env.context().chat)
  const carry = raw.copyState === true
  const keep = raw.keepMessages ?? 0
  if (
    typeof keep !== 'number' ||
    !Number.isSafeInteger(keep) ||
    keep < 0 ||
    keep > source.message.length ||
    (!carry && keep)
  ) {
    throw new ToolError('Use copyState and a valid number of recent messages')
  }
  const summary = text(raw.summary)
  const indexes = raw.summaryIndexes ?? []
  if (!Array.isArray(indexes) || new Set(indexes).size !== indexes.length) {
    throw new ToolError('Use distinct summary indexes')
  }
  const summaries = source.hypaV3Data?.summaries
  const omitted =
    carry && indexes.length
      ? new Set(source.message.slice(0, source.message.length - keep).map(message => message.chatId))
      : null
  const recaps = indexes.map(index => {
    const item = Number.isInteger(index) ? summaries?.[index] : undefined
    if (!item?.text) throw new ToolError('Use a summary number from memory_index')
    if (omitted && !item.chatMemos.some(id => omitted.has(id))) {
      throw new ToolError('This summary already carries over with its messages')
    }
    return item.text
  })
  const change: RoomChange = {
    type: 'chat',
    name,
    carry,
    keep,
    recap: [...recaps, summary].filter(Boolean).join('\n\n'),
    source: { id: source.id, hash: carry || recaps.length ? hashState(source) : null },
    undoLost: true,
  }
  return {
    after: JSON.stringify(
      {
        name,
        copyStateFrom: carry ? source.name : undefined,
        keepMessages: keep,
        summary,
        summaryIndexes: raw.summaryIndexes,
      },
      null,
      2,
    ),
    ...bindRoom(env, change),
  }
}

type RoomChange = {
  type: 'chat'
  name: string
  carry: boolean
  keep: number
  recap: string
  // The room it continues, which must not have changed when anything of it carries over.
  source: { id: string; hash: string | null }
  undoLost: true
}

// What a new room can take over from this one.
const hashState = ({ message, hypaV3Data, localLore, note, scriptstate }: Chat) =>
  hashOf([message.map(({ chatId, data }) => [chatId, data]), hypaV3Data?.summaries, localLore, note, scriptstate])

export function bindRoom({ context }: ChangeEnv, change: RoomChange) {
  const { name, carry, keep, recap, source } = change
  let created: Created
  const unchanged = () => {
    const { chat } = context()
    return !isBusy(chat) && (!source.hash || hashState(chat) === source.hash)
  }
  const prepare = (room: Chat) => {
    room.name = name
    if (carry) {
      if (!unchanged()) throw new ToolError('Room changed')
      room.message = room.message.slice(room.message.length - keep)
    }
    if (recap) room.localLore.push(lore({ comment: name, content: recap, alwaysActive: true }))
  }
  const hashRoom = (room: Chat) => {
    const { bookmarks, card } = context()
    return hashOf([room, bookmarks?.filter(entry => entry.characterId === card.chaId && entry.chatId === room.id)])
  }
  return bind(
    change,
    async () => {
      const { createPersistedChat, createPersistedChatCopy } = await import('../globalApi.svelte')
      const { newChatModelDefaults } = await import('../storage/database.svelte')
      const { card, chat } = context()
      if (!unchanged()) return false
      let room: Chat
      if (carry) room = await createPersistedChatCopy(card, chat, 'Copy', prepare)
      else {
        const blank = { ...createBlankChat(), ...newChatModelDefaults(), fmIndex: -1 }
        prepare(blank)
        room = await createPersistedChat(card, blank)
      }
      created = { id: room.id, hash: hashRoom(room) }
      return true
    },
    async () => {
      const { changeChatTo } = await import('../globalApi.svelte')
      const { getCurrentChat } = await import('../storage/database.svelte')
      const { ensureBookmarkCatalog } = await import('../bookmarks/bookmarkService.svelte')
      const { deleteChat } = await import('../chatUndo')
      await ensureBookmarkCatalog()
      const { card } = context()
      const current = getCurrentChat()
      if (current?.id !== created.id || isBusy(current) || hashRoom(current) !== created.hash) return false
      if (!card.chats.some(room => room.id === source.id)) return false
      await deleteChat(card.chaId, created.id)
      if (getCurrentChat() && card.chats.includes(getCurrentChat())) changeChatTo(source.id)
      return true
    },
  )
}
