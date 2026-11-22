import { getDatabase, pocketKeiVer } from '../storage/database.svelte'
import { DBState, selIdState, triggerRuntime } from '../stores.svelte'
import { isNodeServer } from 'src/ts/platform'
import { getChatVar, getGlobalChatVar, setChatVar } from './chatVar.svelte'
import { calcString } from '../process/infunctions'
import { getPersonaPrompt, getUserName, pickHashRand } from '../util'
import { getModuleLorebooks, getModules } from '../process/modules'
import { getGenerationModelMetadata, getGenerationModelString } from '../process/models/modelString'
import { registerCBS, type RegisterCallback } from '../cbs'
import { dateTimeFormat, makeArray, parseArray, parseCbs, parseDict, type CbsParserArg, type CbsParserEnv } from './cbsCore'
import { getChatPage } from '../storage/chatSelection.svelte'

let matcherInitialized = false
const matcherMap = new Map<string, RegisterCallback>()

function initMatcher(){
    if(matcherInitialized) return
    registerCBS({
        registerFunction({ name, alias, callback }) {
            if(callback === 'doc_only') return
            for(const matcherName of [name, ...alias]){
                matcherMap.set(matcherName, callback)
            }
        },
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
        isNodeServer,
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

export function risuChatParser(da:string, arg:CbsParserArg = {}):string{
    return parseCbs(da, arg, browserCbsEnv)
}
