import { initPanpkaRcbs, rcbsChatParser, type RCBSArgs, type RCBSHost } from '@panpka/rapidcbs'
import wasmUrl from '@panpka/rapidcbs/rcbs.wasm?url'
import { getModuleLorebooks, getModules } from '../process/modules'
import { getGenerationModelMetadata, getGenerationModelString } from '../process/models/modelString'
import { selectedFirstMessage } from '../process/selectedFirstMessage'
import { getDatabase, pocketKeiVer } from '../storage/database.svelte'
import { getChatPage } from '../storage/chatSelection.svelte'
import { selIdState, triggerRuntime } from '../stores.svelte'
import { getPersonaPrompt, getUserName } from '../util'
import type { CbsParserArg } from './cbsCore'
import { getChatVar, getGlobalChatVar, setChatVar } from './chatVar.svelte'

type TextKey = Parameters<RCBSHost<unknown>['getText']>[0]
type BoolKey = Parameters<RCBSHost<unknown>['getBool']>[0]
type ListKey = Parameters<RCBSHost<unknown>['getListItem']>[0]
// The engine asks for one item at a time, so keep built lists for the rest of the render.
type Cache = { modules?: ReturnType<typeof getModules>; lists: Partial<Record<ListKey, readonly unknown[]>> }
type Args = CbsParserArg & RCBSArgs & { cache: Cache }

const selected = () => getDatabase().characters[selIdState.selId]
const selectedChat = () => {
  const character = selected()
  return character?.chats[getChatPage(character)]
}
const messages = () => selectedChat()?.message
const argCharacter = ({ chara }: Args) => (chara && typeof chara !== 'string' ? chara : selected())
const findModule = (name: string | undefined, { cache }: Args) => {
  cache.modules ??= getModules()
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
  for (const card of getDatabase().promptTemplate) {
    if (card.type === 'authornote' && card.defaultText) return card.defaultText
  }
  return ''
}

// Missing values are undefined: the engine then leaves the tag as is, like a throwing matcher in cbsCore.
const texts: Record<TextKey, (arg: Args) => string | undefined> = {
  userName: arg => (arg.consistantChar ? 'username' : getUserName()),
  persona: () => getPersonaPrompt(),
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
  mainPrompt: () => getDatabase().mainPrompt,
  jailbreak: () => getDatabase().jailbreak,
  globalNote: () => getDatabase().globalNote,
  triggerId: () => triggerRuntime.currentTriggerId ?? undefined,
  version: () => pocketKeiVer,
  platform: () => 'node',
  hostLanguage: () => getDatabase().language,
  browserLanguage: () => navigator.language,
  screenWidth: () => window.innerWidth.toString(),
  screenHeight: () => window.innerHeight.toString(),
  maxContext: () => getDatabase().maxContext.toString(),
  modelFullName: () => getGenerationModelString(),
  modelShortName: () => getGenerationModelMetadata('model').shortName,
  modelInternalId: () => getGenerationModelMetadata('model').internalId,
  mainModel: () => getGenerationModelMetadata('model').internalId,
  auxModel: () => getGenerationModelMetadata('submodel').internalId,
  modelFormat: () => getGenerationModelMetadata('model').format,
  modelProvider: () => getGenerationModelMetadata('model').provider,
  modelTokenizer: () => getGenerationModelMetadata('model').tokenizer,
}

const bools: Record<BoolKey, (arg: Args) => boolean> = {
  isGroup: () => false,
  isCharGroup: () => false,
  isGreeting: arg => !!arg.cbsConditions?.firstmsg,
  jailbreakOn: () => !!getDatabase().jailbreakToggle,
  canPrefill: () => getGenerationModelMetadata('model').supportsPrefill,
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
  moduleLorebooks: list(() => getModuleLorebooks(), toJson),
}

const listItems = (key: ListKey, arg: Args) => (arg.cache.lists[key] ??= lists[key].items(arg))

const host: RCBSHost<Args> = {
  getText: (key, arg) => texts[key](arg) ?? undefined,
  getBool: (key, arg) => bools[key](arg),
  getListItem: (key, at, arg) => lists[key].text(listItems(key, arg)?.[at] as never),
  getListLen: (key, arg) => listItems(key, arg)?.length,
  getChatVar: key => getChatVar(key, 'null'),
  setChatVar,
  getGlobalVar: key => getGlobalChatVar(key, 'null'),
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

// "compat" keeps the quirks existing bots rely on.
export const rapidCBSParser = (text: string, arg: CbsParserArg) =>
  rcbsChatParser<Args>(text, { ...arg, compat: 'compat', cache: { lists: {} } })
