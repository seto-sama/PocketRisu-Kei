import { getDatabase, pocketKeiVer, type Chat, type character } from '../storage/database.svelte'
import { DBState, selIdState, triggerRuntime } from '../stores.svelte'
import { getChatVar, getChatVarOf, getGlobalChatVar, setChatVar, setChatVarOf } from './chatVar.svelte'
import { calculateExpression } from '../process/calculate'
import { createChatScopedCbs } from './cbsScoped'
import { getPersonaPrompt, getUserName, pickHashRand } from '../util'
import { getModuleLorebooks, getModules } from '../process/modules'
import {
  getGenerationModelMetadata,
  getGenerationModelString,
  type GenerationModelMode,
} from '../process/models/modelString'
import { registerCBSMatchers, type RegisterCallback } from '../cbs'
import {
  dateTimeFormat,
  hasCbsSyntax,
  makeArray,
  parseArray,
  parseCbs,
  parseDict,
  type CbsParserArg,
  type CbsParserEnv,
} from './cbsCore'
import { getChatDatabase } from '../storage/chatPromptState.svelte'
import { getChatPage } from '../storage/chatSelection.svelte'

const matcherMap = new Map<string, RegisterCallback>()

// Built on use: reading the imported functions at module load breaks partial module mocks.
const browserMatcherDeps = (): Parameters<typeof registerCBSMatchers>[1] => ({
  getDatabase,
  getChatPage,
  getUserName,
  getTriggerId: () => triggerRuntime.currentTriggerId,
  getPersonaPrompt,
  risuChatParser,
  makeArray,
  structuredClone,
  parseArray,
  parseDict,
  getChatVar,
  setChatVar,
  getGlobalChatVar,
  calcString,
  dateTimeFormat,
  getModules,
  getModuleLorebooks,
  pickHashRand,
  getSelectedCharID: () => selIdState.selId,
  getGenerationModelString,
  getGenerationModelMetadata,
  callInternalFunction: () => '',
  isNodeServer: true,
  isMobile: false,
  pocketKeiVer,
})

const calcString = (text: string) => calculateExpression(text, { chat: getChatVar, global: getGlobalChatVar })

function initMatcher() {
  if (!matcherMap.size) registerCBSMatchers(matcherMap, browserMatcherDeps())
}

const browserCbsEnv: CbsParserEnv = {
  matchers: matcherMap,
  ensureMatchers: initMatcher,
  calcString,
  getChatVar,
  getGlobalChatVar,
  getDatabase: () => DBState.db,
  getSelectedCharacter: db => db.characters[selIdState.selId],
}

let rapidCBSParser: typeof import('./rcbs').rapidCBSParser | undefined
let rapidCBSLoading: Promise<void> | undefined

export function loadRapidCBS() {
  rapidCBSLoading ??= import('./rcbs')
    .then(async module => {
      await module.initRapidCBS()
      rapidCBSParser = module.rapidCBSParser
    })
    .catch(error => {
      rapidCBSLoading = undefined
      console.error('Failed to load RapidCBS', error)
    })
  return rapidCBSLoading
}

// Commands whose output is specific to Kei.
const keiCommand = /\{\{\s*(?:risu|codeblock|char[\s_-]*display[\s_-]*asset)\s*[:}]/i
// RapidCBS stores NaN when adding to an unset variable until 0.4.0.
const addVarCommand = /add[\s_-]*var/i

function canUseRapidCBS(da: string, arg: CbsParserArg) {
  const { db } = DBState
  if (!rapidCBSParser || db.useLegacyCBS) return false
  // Editor previews supply their own variables.
  if (arg.variableOverrides || arg.functions || arg.var || arg.db) return false
  if (arg.runVar && addVarCommand.test(da)) return false
  return !!da && hasCbsSyntax(da) && !keiCommand.test(da)
}

export function risuChatParser(da: string, arg: CbsParserArg = {}): string {
  return DBState.db.characters[selIdState.selId] && canUseRapidCBS(da, arg)
    ? rapidCBSParser!(da, arg)
    : parseCbs(da, arg, browserCbsEnv)
}

export function isOpenChat(character: character, chat: Chat) {
  const open = DBState.db.characters[selIdState.selId]
  return !!open && open.chaId === character.chaId && open.chats[getChatPage(open)] === chat
}

// Checks the open chat on every call because a run can outlive a room switch.
export function chatCbsParser(character: character | undefined, source: Chat | undefined | (() => Chat | undefined)) {
  let scopedChat: Chat | undefined
  let scoped: typeof risuChatParser | undefined
  return (text: string, arg: CbsParserArg = {}) => {
    const chat = typeof source === 'function' ? source() : source
    if (!character || !chat || isOpenChat(character, chat)) return risuChatParser(text, arg)
    if (canUseRapidCBS(text, arg)) return rapidCBSParser!(text, arg, { character, chat })
    if (chat !== scopedChat) {
      scopedChat = chat
      scoped = createChatScopedCbs(getChatDatabase(chat), character, chat, () => chatMatcherDeps(character, chat))
    }
    return scoped!(text, arg)
  }
}

function chatMatcherDeps(character: character, chat: Chat): ReturnType<typeof browserMatcherDeps> {
  const getChatVar = (key: string) => getChatVarOf(chat, key, character.defaultVariables)
  const getGlobal = (key: string) => getGlobalChatVar(key, chat)
  return {
    ...browserMatcherDeps(),
    getUserName: () => getUserName(chat),
    getPersonaPrompt: () => getPersonaPrompt(chat),
    getChatVar,
    setChatVar: (key: string, value: string) => void setChatVarOf(chat, key, value),
    getGlobalChatVar: getGlobal,
    calcString: (text: string) => calculateExpression(text, { chat: getChatVar, global: getGlobal }),
    getModules: () => getModules(character, chat),
    getModuleLorebooks: () => getModuleLorebooks(character, chat),
    getGenerationModelString: () => getGenerationModelString(chat),
    getGenerationModelMetadata: (mode?: GenerationModelMode) => getGenerationModelMetadata(mode, chat),
  }
}
