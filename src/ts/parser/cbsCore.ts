import type { matcherArg, RegisterCallback } from '../cbs.ts'
import type { Database, character } from '../storage/database.svelte.ts'

import { blockEndMatcher, blockStartMatcher, legacyBlockMatcher } from './cbsBlocks.ts'
import { parseArray } from './cbsValues.ts'

export { dateTimeFormat, makeArray, parseArray, parseDict, risuEscape, risuUnescape } from './cbsValues.ts'

export type CbsConditions = {
    firstmsg?: boolean
    chatRole?: string
}

export type CbsParserArg = {
    chatID?: number
    db?: Database
    chara?: string | character
    rmVar?: boolean
    var?: { [key: string]: string }
    tokenizeAccurate?: boolean
    consistantChar?: boolean
    visualize?: boolean
    role?: string
    runVar?: boolean
    functions?: Map<string, { data: string; arg: string[] }>
    callStack?: number
    variableOverrides?: matcherArg['variableOverrides']
    cbsConditions?: CbsConditions
}

export type CbsParserEnv = {
    matchers: Map<string, RegisterCallback>
    ensureMatchers?: () => void
    calcString: (text: string) => number
    getChatVar: (key: string) => string
    getGlobalChatVar: (key: string) => string
    getDatabase: () => Database
    getSelectedCharacter: (db: Database) => character | undefined
}

function matcher(
    p1: string,
    matcherArg: matcherArg,
    vars: { [key: string]: string } | null,
    env: CbsParserEnv,
):
    | {
          text: string
          var: { [key: string]: string }
      }
    | string
    | null {
    env.ensureMatchers?.()

    try {
        if (p1.startsWith('? ')) {
            const substring = p1.substring(2)
            return env.calcString(substring).toString()
        }
        const colonIndex = p1.indexOf(':')
        const rawName = colonIndex < 0 ? p1 : p1.slice(0, colonIndex)
        const name = /^[a-z0-9]+$/.test(rawName) ? rawName : rawName.toLocaleLowerCase().replace(/[\s_-]/g, '')
        const callback = env.matchers.get(name)
        if (callback) {
            const separator = p1[colonIndex + 1] === ':' ? '::' : ':'
            const args = colonIndex < 0 ? [] : p1.slice(colonIndex + separator.length).split(separator)
            return callback(p1, matcherArg, args, vars)
        }
    } catch {}

    return null
}

export function hasCbsSyntax(text: string) {
    return text.includes('{{') || text.includes('{#') || /<(?:user|char|bot)>/i.test(text)
}

export function parseCbs(da: string, arg: CbsParserArg, env: CbsParserEnv): string {
    if (da == null) return ''
    arg.callStack = (arg.callStack ?? 0) + 1

    if (arg.callStack > 20) {
        return 'ERROR: Call stack limit reached'
    }

    if (!hasCbsSyntax(da)) {
        return da
    }
    const chatID = arg.chatID ?? -1
    const db = arg.db ?? env.getDatabase()
    const aChara = arg.chara
    let chara: character | string = null

    if (aChara) {
        chara = aChara
    }
    if (arg.tokenizeAccurate) {
        const selchar = chara ?? env.getSelectedCharacter(db)
        if (!selchar) {
            chara = 'bot'
        }
    }

    let pointer = 0
    const stackType = new Uint8Array(512)
    const parents: string[] = []
    let current = ''
    function enter(type: number) {
        parents.push(current)
        current = ''
        stackType[parents.length + 1] = type
    }
    function leave() {
        const text = current
        current = parents.pop()!
        return text
    }
    const blocks: ReturnType<typeof blockStartMatcher>[] = []
    let pureMode = false
    let tempVar: { [key: string]: string } = {}
    const functions: Map<
        string,
        {
            data: string
            arg: string[]
        }
    > = arg.functions ?? new Map()

    const matcherObj = {
        chatID: chatID,
        chara: chara,
        rmVar: arg.rmVar ?? false,
        db: db,
        var: arg.var ?? null,
        tokenizeAccurate: arg.tokenizeAccurate ?? false,
        displaying: arg.visualize ?? false,
        role: arg.role,
        runVar: arg.runVar ?? false,
        consistantChar: arg.consistantChar ?? false,
        cbsConditions: arg.cbsConditions ?? {},
        variableOverrides: arg.variableOverrides,
        callStack: arg.callStack,
        getNested: () => {
            return [...parents, current].reverse()
        },
        setNestedRoot: (val: string) => {
            current = val
        },
    }

    da = da.replace(/<(user|char|bot)>/gi, '{{$1}}')

    const opener = /\{[{#]/g
    const delimiter = /\{[{#]|[}#]\}/g
    while (pointer < da.length) {
        // Only an open tag can consume a closing delimiter. Block bodies are plain text.
        const scan = stackType[parents.length + 1] === 1 ? delimiter : opener
        scan.lastIndex = pointer
        if (!scan.test(da)) {
            current += da.slice(pointer)
            break
        }
        const start = scan.lastIndex - 2
        if (start > pointer) current += da.slice(pointer, start)
        pointer = scan.lastIndex
        switch (da[start]) {
            case '{': {
                enter(1)
                break
            }
            case '#': {
                const dat = leave()
                const mc = legacyBlockMatcher(dat)
                current += mc ?? `{#${dat}#}`
                break
            }
            case '}': {
                const dat = leave()
                if (dat.startsWith('#') || dat.startsWith(':')) {
                    if (pureMode) {
                        current += `{{${dat}}}`
                        if (dat !== ':else') {
                            enter(6)
                        }
                        break
                    }
                    const matchResult = blockStartMatcher(dat, matcherObj, env)
                    if (matchResult.type === 'nothing') {
                        current += `{{${dat}}}`
                        break
                    } else {
                        enter(5)
                        blocks.push(matchResult)
                        if (
                            matchResult.type === 'ignore' ||
                            matchResult.type === 'pure' ||
                            matchResult.type === 'each' ||
                            matchResult.type === 'function' ||
                            matchResult.type === 'pure-display' ||
                            matchResult.type === 'escape'
                        ) {
                            pureMode = true
                        }
                        break
                    }
                }
                if (dat.startsWith('/') && !dat.startsWith('//')) {
                    if (stackType[parents.length + 1] === 5) {
                        const blockType = blocks.pop()!
                        // Nested blocks in pure mode use stack type 6 and never enter blocks.
                        pureMode = false
                        const dat2 = leave()
                        const matchResult = blockEndMatcher(dat2, blockType)
                        if (blockType.type === 'each') {
                            const asIndex = blockType.type2.lastIndexOf(' as ')
                            let sub = blockType.type2.substring(asIndex + 4).trim()
                            let array = parseArray(blockType.type2.substring(0, asIndex))
                            if (asIndex === -1) {
                                // Handle the older `each` syntax without `as`.
                                const subind = blockType.type2.lastIndexOf(' ')
                                if (subind === -1) {
                                    break
                                }
                                sub = blockType.type2.substring(subind + 1)
                                array = parseArray(blockType.type2.substring(0, subind))
                            }
                            let added = ''
                            for (let i = 0; i < array.length; i++) {
                                added += matchResult.replaceAll(
                                    `{{slot::${sub}}}`,
                                    typeof array[i] === 'string' ? (array[i] as string) : JSON.stringify(array[i]),
                                )
                            }
                            da =
                                da.substring(0, pointer) +
                                (blockType.mode === 'keep' ? added : added.trim()) +
                                da.substring(pointer)
                            break
                        }
                        if (blockType.type === 'function') {
                            functions.set(blockType.funcArg[0], {
                                data: matchResult,
                                arg: blockType.funcArg.slice(1),
                            })
                            break
                        }
                        if (blockType.type === 'pure-display') {
                            current += matchResult.replaceAll('{{', '\\{\\{').replaceAll('}}', '\\}\\}')
                            break
                        }
                        current += matchResult
                        break
                    }
                    if (stackType[parents.length + 1] === 6) {
                        const sft = leave()
                        current += sft + `{{${dat}}}`
                        break
                    }
                }
                if (dat.startsWith('call::')) {
                    if (arg.callStack && arg.callStack > 20) {
                        current += `ERROR: Call stack limit reached`
                        break
                    }
                    const argData = dat.split('::').slice(1)
                    const funcName = argData[0]
                    const func = functions.get(funcName)
                    if (func) {
                        let data = func.data
                        for (let i = 0; i < argData.length; i++) {
                            data = data.replaceAll(`{{arg::${i}}}`, argData[i])
                        }
                        arg.functions = functions
                        current += parseCbs(data, arg, env)
                        break
                    }
                }
                const mc = pureMode ? null : matcher(dat, matcherObj, tempVar, env)
                if (!mc && mc !== '') {
                    current += `{{${dat}}}`
                } else if (typeof mc === 'string') {
                    current += mc
                } else {
                    current += mc.text
                    tempVar = mc.var
                    if (tempVar['__force_return__']) {
                        return tempVar['__return__'] ?? 'null'
                    }
                }
                break
            }
        }
    }
    if (parents.length === 0) {
        return current
    }
    let result = ''
    while (parents.length > 0) {
        let dat = stackType[parents.length + 1] === 1 ? '{{' : '<'
        dat += leave()
        result = dat + result
    }
    return current + result
}
