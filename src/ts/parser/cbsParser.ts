import { getDatabase, pocketKeiVer } from '../storage/database.svelte'
import { DBState, selIdState, triggerRuntime } from '../stores.svelte'
import { getChatVar, getGlobalChatVar, setChatVar } from './chatVar.svelte'
import { calcString } from '../process/infunctions'
import { getPersonaPrompt, getUserName, pickHashRand } from '../util'
import { getModuleLorebooks, getModules } from '../process/modules'
import { getGenerationModelMetadata, getGenerationModelString } from '../process/models/modelString'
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
import { getChatPage } from '../storage/chatSelection.svelte'

let matcherInitialized = false
const matcherMap = new Map<string, RegisterCallback>()

function initMatcher() {
  if (matcherInitialized) return
  registerCBSMatchers(matcherMap, {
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
  matcherInitialized = true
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

function canUseRapidCBS(da: string, arg: CbsParserArg) {
  const { db } = DBState
  if (!rapidCBSParser || !db.useRapidCBS || !db.characters[selIdState.selId]) return false
  // Editor previews supply their own variables.
  if (arg.variableOverrides || arg.functions || arg.var || arg.db) return false
  return !!da && hasCbsSyntax(da) && !keiCommand.test(da)
}

export function risuChatParser(da: string, arg: CbsParserArg = {}): string {
  return canUseRapidCBS(da, arg) ? rapidCBSParser!(da, arg) : parseCbs(da, arg, browserCbsEnv)
}
