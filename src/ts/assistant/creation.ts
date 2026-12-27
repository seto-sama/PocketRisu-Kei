import { ToolError } from './toolError'
import { createBlankChat } from '../../../shared/characterDefaults.mjs'
import { importChatTool } from '../../../shared/assistantTool.mjs'
import { moveToTrash } from '../characterTrash'
import { createEntityId } from '../id'
import { setModuleScope } from '../process/moduleSelection'
import { activeRegexScriptTypes } from '../process/regexScriptCore'
import type { RisuModule } from '../process/modules'
import type { triggerscript } from '../process/triggerTypes'
import type { character, Chat, customscript, loreBook, RisuPersona } from '../storage/database.svelte'
import { cloneStoredValue } from '../storage/cloneStoredValue'
import type { ProposalEnv } from './proposals'
import { isBusy, isLoaded, loadedRoom } from './room'
import type { Context, Proposal } from './types'

type Raw = Record<string, unknown>
type Text = (value: unknown) => string
type Addition = Pick<Proposal, 'after' | 'apply'>

export const regexTypes: string[] = [...activeRegexScriptTypes, 'disabled']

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
  const type = raw.type
  if (typeof type !== 'string' || !regexTypes.includes(type)) throw new ToolError('Unknown regex type')
  const flag = text(raw.flag)
  return { comment: text(raw.comment), in: text(raw.in), out: text(raw.out), type, flag, ableFlag: !!flag }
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

export function createProposal(
  kind: 'character' | 'module' | 'chat',
  raw: Raw,
  text: Text,
  { context, dirty }: Pick<ProposalEnv, 'context' | 'dirty'>,
): Addition {
  const name = text(raw.name).trim()
  if (!name) throw new ToolError('A name is required')
  if (kind === 'chat') return createRoom(context, name, raw, text)
  const lorebook = list(raw.lorebook, item => lore(item, text))
  const scripts = list(raw.regex, item => regex(item, text))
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
      apply() {
        const { db, chat, card } = context()
        if (enable && isBusy(chat)) return null
        if (db.modules.some(m => m.id === module.id)) return null
        db.modules.push(cloneStoredValue(module))
        if (enable) {
          dirty(card.chaId, chat.id)
          setModuleScope(card, chat, module.id, 'chat')
        }
        return async () => {
          const { deleteModuleWithUndo } = await import('../settingsUndo')
          const current = context()
          const id = module.id
          if (contents(current.db.modules.find(m => m.id === id)) !== contents(module)) return false
          if (enable && (current.chat !== chat || chat.isStreaming || !chat.modules?.includes(id))) return false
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
          deleteModuleWithUndo(module.id)
          return true
        }
      },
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
    async apply() {
      const { createBlankChar } = await import('../blankCharacter')
      const { checkCharOrder, requestImmediateSave } = await import('../globalApi.svelte')
      const { db } = context()
      const card = Object.assign(createBlankChar(), cloneStoredValue(fields))
      db.characters.push(card)
      checkCharOrder()
      const snapshot = contents(card)
      return () => {
        const created = context().db.characters.find(item => item.chaId === card.chaId)
        if (!created || contents(created) !== snapshot) return false
        moveToTrash(db.characterOrder, created)
        checkCharOrder()
        // The new card is not open, so its trash mark is not tracked for saving.
        void requestImmediateSave({ characterIds: [card.chaId] })
        return true
      }
    },
  }
}

export async function importRoom(
  context: () => Context,
  rooms: string[],
  args: unknown,
  dirty: (characterId: string, chatId: string) => void,
): Promise<Proposal> {
  const { source, fields } = itemObject(args)
  const { card, chat } = context()
  const id = typeof source === 'number' && Number.isInteger(source) && rooms[source]
  if (!id || !isLoaded(chat) || chat.id === id) throw new ToolError('Read rooms and choose another room')
  const allowed = importChatTool.parameters.properties.fields.items.enum
  if (!Array.isArray(fields) || !fields.length || fields.some(key => !allowed.includes(key))) {
    throw new ToolError('Choose which room fields to replace')
  }
  if (card.chats.find(room => room.id === id)?._placeholder) {
    const { ensureChatHydrated } = await import('../storage/chatStorage')
    if (context().chat !== chat) throw new ToolError('Room changed')
    await ensureChatHydrated(
      card,
      card.chats.findIndex(room => room.id === id),
    )
  }
  const origin = card.chats.find(room => room.id === id)
  if (isBusy(origin) || context().chat !== chat) {
    throw new ToolError('Source unavailable')
  }
  const keys = fields as (keyof Chat)[]
  const select = (room: Chat) => Object.fromEntries(keys.map(key => [key, room[key]]))
  const previous = JSON.stringify(select(chat))
  const incoming = JSON.stringify(select(origin))
  const swap = (expected: string, next: string) => {
    if (context().chat !== chat || chat.isStreaming || JSON.stringify(select(chat)) !== expected) return false
    dirty(card.chaId, chat.id)
    Object.assign(chat, select(JSON.parse(next)))
    return true
  }
  return {
    kind: 'edit',
    target: 'chat.import',
    status: 'pending',
    before: JSON.stringify({ room: chat.name, ...select(chat) }, null, 2),
    after: JSON.stringify({ from: origin.name, ...select(origin) }, null, 2),
    apply() {
      if (!card.chats.includes(origin) || origin.isStreaming || JSON.stringify(select(origin)) !== incoming) return null
      if (!swap(previous, incoming)) return null
      return () => swap(incoming, previous)
    },
  }
}

function createRoom(context: () => Context, name: string, raw: Raw, text: Text): Addition {
  const source = loadedRoom(context().chat)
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
  const snapshot = carry || recaps.length ? contents(source) : null
  const unchanged = () => context().chat === source && !isBusy(source) && (!snapshot || contents(source) === snapshot)
  const prepare = (room: Chat) => {
    room.name = name
    if (carry) {
      if (!unchanged()) throw new ToolError('Room changed')
      room.message = room.message.slice(room.message.length - keep)
    }
    const recap = [...recaps, summary].filter(Boolean).join('\n\n')
    if (recap) room.localLore.push(lore({ comment: name, content: recap, alwaysActive: true }))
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
    async apply() {
      const { createPersistedChat, createPersistedChatCopy, changeChatTo } = await import('../globalApi.svelte')
      const { getCurrentChat, newChatModelDefaults } = await import('../storage/database.svelte')
      const { deleteChat } = await import('../chatUndo')
      const { card, chat } = context()
      if (!unchanged()) return null
      let created: Chat
      if (carry) created = await createPersistedChatCopy(card, chat, 'Copy', prepare)
      else {
        const blank = { ...createBlankChat(), ...newChatModelDefaults(), fmIndex: -1 }
        prepare(blank)
        created = await createPersistedChat(card, blank)
      }
      const snapshotRoom = (room: Chat) =>
        contents([
          room,
          context().bookmarks?.filter(entry => entry.characterId === card.chaId && entry.chatId === room.id),
        ])
      const saved = snapshotRoom(created)
      return async () => {
        const current = getCurrentChat()
        if (
          context().card !== card ||
          current?.id !== created.id ||
          current.isStreaming ||
          snapshotRoom(current) !== saved
        ) {
          return false
        }
        if (!card.chats.some(room => room.id === source.id)) return false
        await deleteChat(card.chaId, created.id)
        if (getCurrentChat() && card.chats.includes(getCurrentChat())) changeChatTo(source.id)
        return true
      }
    },
  }
}
