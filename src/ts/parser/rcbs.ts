import { initPanpkaRcbs, rcbsChatParser, type RCBSArgs, type RCBSHost } from '@panpka/rapidcbs'
import wasmUrl from '@panpka/rapidcbs/rcbs.wasm?url'
import { getModuleLorebooks, getModules } from '../process/modules'
import { getGenerationModelMetadata } from '../process/models/modelString'
import { selectedFirstMessage } from '../process/selectedFirstMessage'
import { getChatDatabase } from '../storage/chatPromptState.svelte'
import {
  getCurrentCharacter,
  getCurrentChat,
  pocketKeiVer,
  type Chat,
  type character,
} from '../storage/database.svelte'
import { triggerRuntime } from '../stores.svelte'
import { getPersonaPrompt, getUserName } from '../util'
import type { CbsParserArg } from './cbsCore'
import { getChatVarOf, getGlobalChatVar, setChatVarOf } from './chatVar.svelte'

type TextKey = Parameters<RCBSHost<unknown>['getText']>[0]
type BoolKey = Parameters<RCBSHost<unknown>['getBool']>[0]
type ListKey = Parameters<RCBSHost<unknown>['getListItem']>[0]
// The engine asks for one item at a time, so keep built lists for the rest of the render.
type Cache = { modules?: ReturnType<typeof getModules>; lists: Partial<Record<ListKey, readonly unknown[]>> }
type Args = CbsParserArg & RCBSArgs & { cache: Cache }

// RapidCBS host callbacks do not receive the render arguments.
let target: { character: character; chat: Chat } | undefined

const database = () => getChatDatabase(target?.chat)
const selected = () => target?.character ?? getCurrentCharacter()
const selectedChat = () => target?.chat ?? getCurrentChat()
const model = () => getGenerationModelMetadata('model', target?.chat)
const messages = () => selectedChat()?.message
const argCharacter = ({ chara }: Args) => (chara && typeof chara !== 'string' ? chara : selected())
const findModule = (name: string | undefined, { cache }: Args) => {
  cache.modules ??= getModules(target?.character, target?.chat)
  return cache.modules.find(module => module.namespace === name)
}

function characterName({ chara, consistantChar }: Args) {
  if (consistantChar) return 'botname'
  const character = selected()
  if (character) return character.nickname || character.name
  return typeof chara === 'string' ? chara : chara?.name
}

function authorNote() {
  const note = selectedChat()?.note
  if (note) return note
  for (const card of database().promptTemplate) {
    if (card.type === 'authornote' && card.defaultText) return card.defaultText
  }
  return ''
}

// Missing values are undefined: the engine then leaves the tag as is, like a throwing matcher in cbsCore.
const texts: Record<TextKey, (arg: Args) => string | undefined> = {
  userName: arg => (arg.consistantChar ? 'username' : getUserName(target?.chat)),
  persona: () => getPersonaPrompt(target?.chat),
  charName: characterName,
  charId: () => selected()?.chaId,
  chatId: () => selectedChat()?.id,
  personality: () => '',
  description: arg => argCharacter(arg)?.desc,
  scenario: () => '',
  exampleMsg: () => '',
  authorNote,
  currentRole: arg => arg.cbsConditions?.chatRole || undefined,
  defaultRole: arg => arg.role,
  greeting: () => {
    const character = selected()
    return character && selectedFirstMessage(character, selectedChat()?.fmIndex)
  },
  greetingIndex: () => selectedChat()?.fmIndex.toString(),
  mainPrompt: () => database().mainPrompt,
  jailbreak: () => database().jailbreak,
  globalNote: () => database().globalNote,
  triggerId: () => triggerRuntime.currentTriggerId ?? undefined,
  version: () => pocketKeiVer,
  platform: () => 'node',
  hostLanguage: () => database().language,
  browserLanguage: () => navigator.language,
  screenWidth: () => window.innerWidth.toString(),
  screenHeight: () => window.innerHeight.toString(),
  maxContext: () => database().maxContext.toString(),
  modelFullName: () => model().name,
  modelShortName: () => model().shortName,
  modelInternalId: () => model().internalId,
  mainModel: () => model().internalId,
  auxModel: () => getGenerationModelMetadata('submodel', target?.chat).internalId,
  modelFormat: () => model().format,
  modelProvider: () => model().provider,
  modelTokenizer: () => model().tokenizer,
}

const bools: Record<BoolKey, (arg: Args) => boolean> = {
  isGroup: () => false,
  isCharGroup: () => false,
  isGreeting: arg => !!arg.cbsConditions?.firstmsg,
  jailbreakOn: () => !!database().jailbreakToggle,
  canPrefill: () => model().supportsPrefill,
}

const assetNames = () => selected()?.additionalAssets
const toJson = (value: unknown) => (value === undefined ? undefined : JSON.stringify(value))

type List = { items: (arg: Args) => readonly unknown[] | undefined; text: (item: never) => string | undefined }
const list = <T>(items: (arg: Args) => readonly T[] | undefined, text: (item: T) => string | undefined): List => ({
  items,
  text,
})

const lists: Record<ListKey, List> = {
  messages: list(messages, toJson),
  messageTexts: list(messages, message => message?.data),
  messageRoles: list(messages, message => message?.role),
  emotions: list(assetNames, asset => asset?.[0]),
  assets: list(assetNames, asset => asset?.[0]),
  displays: list(
    () => {
      const character = selected()
      if (!character?.prebuiltAssetCommand) return []
      const excludes = character.prebuiltAssetExclude ?? []
      return (character.additionalAssets ?? []).filter(asset => !excludes.includes(asset[1]))
    },
    asset => asset?.[0],
  ),
  charLorebooks: list(arg => argCharacter(arg)?.globalLore ?? [], toJson),
  chatLorebooks: list(() => selectedChat()?.localLore ?? [], toJson),
  moduleLorebooks: list(() => getModuleLorebooks(target?.character, target?.chat), toJson),
}

const listItems = (key: ListKey, arg: Args) => (arg.cache.lists[key] ??= lists[key].items(arg))

const host: RCBSHost<Args> = {
  getText: (key, arg) => texts[key](arg) ?? undefined,
  getBool: (key, arg) => bools[key](arg),
  getListItem: (key, at, arg) => lists[key].text(listItems(key, arg)?.[at] as never),
  getListLen: (key, arg) => listItems(key, arg)?.length,
  getChatVar: key => getChatVarOf(selectedChat(), key, selected().defaultVariables),
  setChatVar: (key, value) => void setChatVarOf(selectedChat(), key, value),
  getGlobalVar: key => getGlobalChatVar(key, target?.chat),
  getCurrIndex: ({ chatID = -1 }) => (chatID === -1 ? undefined : chatID),
  getLastMsg: (role, end) => {
    const index = messages()?.findLastIndex((message, i) => i < end && message.role === role) ?? -1
    return index === -1 ? undefined : index
  },
  getMsgTime: at => {
    const message = messages()?.[at]
    return message && (message.time || null)
  },
  isModuleEnabled: (name, arg) => findModule(name, arg) !== undefined,
  getModuleAsset: (name, at, arg) => findModule(name, arg)?.assets?.[at]?.[0],
  getModuleAssetLen: (name, arg) => findModule(name, arg)?.assets?.length,
}

export const initRapidCBS = () => initPanpkaRcbs(wasmUrl, host)

export function rapidCBSParser(text: string, arg: CbsParserArg, scope?: typeof target) {
  const outer = target
  target = scope
  try {
    return rcbsChatParser<Args>(text, { ...arg, cache: { lists: {} } })
  } catch (error) {
    // Runaway templates show the same text as in RisuAI.
    const message = String(error)
    if (message.includes('depth budget')) return 'ERROR: Call stack limit reached'
    if (message.includes('alloc budget')) return 'ERROR: Allocation limit reached'
    throw error
  } finally {
    target = outer
  }
}
