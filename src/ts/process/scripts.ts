import { isDebugEnabled } from 'src/ts/debug'
import { getChatPage } from 'src/ts/storage/chatSelection.svelte'
import { Buffer } from 'buffer'
import { untrack } from 'svelte'
import { renderRevision, selIdState } from "../stores.svelte";
import { type character, type customscript, getDatabase, getCurrentCharacter, getCurrentChat } from "../storage/database.svelte";
import { downloadFile } from "../globalApi.svelte";
import { alertError, notifySuccess } from "../alert.svelte";
import { language } from "src/lang";
import { findCharacterbyId, selectSingleImportFile } from "../util";
import type { CbsConditions } from "../parser/cbsCore";
import { risuChatParser as risuChatParserOrg } from "../parser/cbsParser";
import type { simpleCharacterArgument } from "../parser/types";
import { getModuleRegexScripts } from "./modules";
import { hasLuaEditListener, runLuaEditTrigger } from "./scriptings";
import { pluginRuntime } from "../plugins/pluginRuntime";
import { runTrigger } from "./triggers";
import { applyRegexScripts, type ScriptMode } from "./regexScriptCore";

export type { ScriptMode }

export async function processScript(char:character, data:string, mode:ScriptMode, cbsConditions:CbsConditions = {}){
    return (await processScriptFull(char, data, mode, -1, cbsConditions)).data
}

export function exportRegex(script:customscript[]){
    const data = Buffer.from(JSON.stringify({
        type: 'regex',
        data: script
    }), 'utf-8')
    downloadFile(`regexscript_export.json`,data)
    notifySuccess(language.browserDownloadStarted)
}

export async function importRegex(o:customscript[]):Promise<customscript[]>{
    const filedata = (await selectSingleImportFile())?.data
    if(!filedata){
        return o
    }
    try {
        const imported= JSON.parse(Buffer.from(filedata).toString('utf-8'))
        if(imported.type === 'regex' && imported.data){
            const datas:customscript[] = imported.data
            const script = o
            for(const data of datas){
                script.push(data)
            }
            return o
        }
        else{
            alertError("File invaid or corrupted")
        }

    } catch (error) {
        alertError(error)
    }
    return o
}

let processScriptCache = new Map<string, string>()
let processScriptCacheRevision = ''

// Display and chat-room invalidations bump these revisions; drop results computed before them.
// Untracked so a render or effect that runs scripts does not start depending on the revisions.
function currentScriptCache() {
    const revision = untrack(() => `${renderRevision.display}:${renderRevision.chatRoom}`)
    if (revision !== processScriptCacheRevision) {
        processScriptCache = new Map()
        processScriptCacheRevision = revision
    }
    return processScriptCache
}

function generateScriptCacheKey(scripts: customscript[], data: string, mode: ScriptMode, chatID = -1, cbsConditions: CbsConditions = {}) {
    let hash = data + '|||' + mode + '|||';
    for (const script of scripts) {
        if(script.type !== mode){
            continue
        }
        hash += `${script.flag?.includes('<cbs>') ? risuChatParser(script.in, { chatID: chatID, cbsConditions }) : script.in}|||${script.out}${chatID}|||${script.flag ?? ''}|||${script.ableFlag ? 1 : 0}`;
    }
    return hash;
}

function cacheScript(hash:string, result:string){
    const cache = currentScriptCache()
    cache.set(hash, result)

    if(cache.size > 1000){
        cache.delete(cache.keys().next().value)
    }

}

function getScriptCache(hash:string){
    return currentScriptCache().get(hash)
}

export async function processScriptFull(char:character|simpleCharacterArgument, data:string, mode:ScriptMode, chatID = -1, cbsConditions:CbsConditions = {}){
    if (mode !== 'editprocess' && hasLuaEditListener(char, mode)) {
        data = await runLuaEditTrigger(char, mode, data, { index:chatID })
    }

    if(mode === 'editdisplay'){
        const currentChar = getCurrentCharacter()
        if(currentChar){
            try{
                const perf = isDebugEnabled() ? performance.now() : 0
                const d = await runTrigger(currentChar, 'display', {
                    chat: getCurrentChat(),
                    displayMode: true,
                    displayData: data
                })
    
                data = d?.displayData ?? data
                if (isDebugEnabled()) {
                    console.debug('Trigger time', performance.now() - perf)
                }
            }
            catch(e){
                console.error(e)
            }
        }
    }

    data = await runPluginEditHandlers(mode, data)

    data = risuChatParser(data, { chatID: chatID, cbsConditions })
    const scripts = regexScriptsFor(char)
    const hash = generateScriptCacheKey(scripts, data, mode, chatID, cbsConditions)
    const cached = getScriptCache(hash)
    if(cached){
        return {data: cached}
    }

    if(scripts.length === 0){
        cacheScript(hash, data)
        return {data}
    }
    data = applyRegexScripts(data, scripts, mode, {
        chatID,
        parse: text => risuChatParser(text, { chatID: chatID, cbsConditions }),
        getTarget: selectedScriptTarget,
        onError: error => console.error(error),
    })
    cacheScript(hash, data)

    return {data}
}

export async function runPluginEditHandlers(mode:ScriptMode, data:string){
    for(const plugin of pluginRuntime[mode]){
        const res = await plugin(data)
        if(res !== null && res !== undefined){
            data = res
        }
    }
    return data
}

function regexScriptsFor(char:character|simpleCharacterArgument){
    return (getDatabase().presetRegex ?? []).concat(char.customscript).concat(getModuleRegexScripts())
}

function selectedScriptTarget(){
    const selchar = getDatabase().characters[selIdState.selId]
    return selchar ? { chat: selchar.chats[getChatPage(selchar)], character: selchar } : undefined
}

/**
 * Lua listeners and @@inject write server-owned chat state, so the preview
 * skips Lua and runs inject on a throwaway copy.
 */
export async function previewOutputScripts(charArg:character|simpleCharacterArgument|string|null, data:string, chatID:number, cbsConditions:CbsConditions = {}){
    const char = typeof charArg === 'string' ? findCharacterbyId(charArg) : charArg
    if(!char) return data
    data = await runPluginEditHandlers('editoutput', data)
    const parse = (text:string) => risuChatParser(text, { chatID, cbsConditions })
    data = parse(data)
    const scripts = regexScriptsFor(char)
    if(scripts.length === 0) return data
    return applyRegexScripts(data, scripts, 'editoutput', {
        chatID,
        parse,
        getTarget: () => {
            const target = selectedScriptTarget()
            return target && {
                character: target.character,
                chat: {
                    ...target.chat,
                    message: target.chat.message.map(message => ({
                        ...message,
                        swipes: message.swipes && [...message.swipes],
                    })),
                },
            }
        },
        onError: error => console.error(error),
    })
}


export const risuChatParser = risuChatParserOrg

// Raw-text LLM translation keys its cache on this result, so the HypaV3 views
// must call it with the same arguments.
export function parseChatDisplayMessage(data: string, arg: {
    name: string
    chatID: number
    cbsConditions: CbsConditions
}): string {
    return risuChatParserOrg(data, {
        chara: arg.name,
        chatID: arg.chatID,
        rmVar: true,
        visualize: true,
        cbsConditions: arg.cbsConditions,
    })
}
