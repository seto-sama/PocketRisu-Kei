import { registerCharacterCommands, registerChatCommands, registerHistoryCommands } from './cbs/context.ts'
import { registerMessageTimeCommands, registerClockCommands } from './cbs/time.ts'
import { registerOperationCommands } from './cbs/operations.ts'
import { registerCollectionCommands, registerRangeCommands, registerAggregateCommands } from './cbs/collections.ts'
import { registerAssetCommands, registerModuleCommands } from './cbs/assets.ts'
import { registerUtilityCommands } from './cbs/utilities.ts'
import { registerRandomCommands } from './cbs/random.ts'
import { registerOutputCommands } from './cbs/output.ts'
import { registerSyntaxCommands } from './cbs/syntax.ts'
import type { Database, character, loreBook } from './storage/database.svelte.ts'
import type { CbsConditions } from './parser/cbsCore.ts'
import type { RisuModule } from './process/modules.ts'
import type { GenerationModelMetadata, GenerationModelMode } from './process/models/modelString.ts'

export const defaultCBSRegisterArg: CBSRegisterArg = {
    registerFunction: () => {
        throw new Error('registerFunction not implemented')
    },
    getDatabase: () => {
        throw new Error('getDatabase not implemented')
    },
    getUserName: () => 'placeholder_user',
    getTriggerId: () => null,
    getPersonaPrompt: () => 'placeholder_persona',
    risuChatParser: (text: string) => text,
    makeArray: (arr: string[]) => JSON.stringify(arr),
    structuredClone: globalThis.structuredClone,
    parseArray: (str: string) => {
        try {
            return JSON.parse(str)
        } catch {
            return []
        }
    },
    parseDict: (str: string) => {
        try {
            return JSON.parse(str)
        } catch {
            return {}
        }
    },
    getChatVar: () => '',
    setChatVar: () => {},
    getGlobalChatVar: () => '',
    calcString: () => 0,
    dateTimeFormat: (format: string, timestamp?: number) => {
        const date = timestamp ? new Date(timestamp * 1000) : new Date()
        return date.toISOString()
    },
    getModules: () => [],
    getModuleLorebooks: () => [],
    pickHashRand: () => Math.random(),
    getSelectedCharID: () => 0,
    getChatPage: () => 0,
    getGenerationModelString: () => 'Placeholder Model',
    getGenerationModelMetadata: () => ({
        presetId: 'placeholder',
        name: 'Placeholder Model',
        shortName: 'Placeholder Model',
        internalId: 'placeholder',
        format: 'placeholder',
        provider: 'placeholder',
        tokenizer: 'tik',
        supportsPrefill: false,
        streaming: false,
        vision: false,
        audioInput: false,
        videoInput: false,
    }),
    callInternalFunction: (_args: string[]) => {
        return ''
    },
    isNodeServer: false,
    isMobile: false,
    pocketKeiVer: '0.0.0',
}

export type matcherArg = {
    chatID: number
    db: Database
    chara: character | string
    rmVar: boolean
    var?: { [key: string]: string }
    tokenizeAccurate?: boolean
    consistantChar?: boolean
    displaying?: boolean
    role?: string
    runVar?: boolean
    funcName?: string
    text?: string
    recursiveCount?: number
    lowLevelAccess?: boolean
    variableOverrides?: {
        chat?: Record<string, string>
        global?: Record<string, string>
    }
    cbsConditions: CbsConditions
    triggerId?: string
    cachedResults?: Map<string, { args: string[]; value: string }>
    getNested?: () => string[]
    setNestedRoot?: (val: string) => void
}
export type RegisterCallback = (
    str: string,
    matcherArg: matcherArg,
    args: string[],
    vars: { [key: string]: string } | null,
) =>
    | {
          text: string
          var: { [key: string]: string }
      }
    | string
    | null

export type CBSDefinition = {
    name: string
    callback: RegisterCallback | 'doc_only'
    alias: string[]
    description: string
    hint?: string
    deprecated?: {
        message: string
        since?: string
        replacement?: string
    }
    internalOnly?: boolean
    preview?: 'expression' | 'chatVariable' | 'globalVariable' | 'condition'
}

export type CBSRegisterArg = {
    registerFunction: (arg: CBSDefinition) => void | Promise<void>
    getDatabase: () => Database
    getUserName: () => string
    getTriggerId: () => string | null
    getPersonaPrompt: () => string
    risuChatParser: (text: string, arg: matcherArg) => string
    makeArray: (arr: unknown[]) => string
    structuredClone: <T>(obj: T) => T
    parseArray: (str: string) => unknown[]
    parseDict: (str: string) => { [key: string]: unknown }
    getChatVar: (key: string) => string
    setChatVar: (key: string, value: string) => void
    getGlobalChatVar: (key: string) => string
    calcString: (str: string) => number
    dateTimeFormat: (format: string, timestamp?: number) => string
    getModules: () => RisuModule[]
    getModuleLorebooks: () => loreBook[]
    pickHashRand: (seed: number, hash: string) => number
    getSelectedCharID: () => number
    getChatPage: (character?: character) => number
    getGenerationModelString: () => string
    getGenerationModelMetadata: (mode?: GenerationModelMode) => GenerationModelMetadata
    callInternalFunction: (args: string[]) => string
    isNodeServer: boolean
    isMobile: boolean
    pocketKeiVer: string
}

export function registerCBSMatchers(
    matchers: Map<string, RegisterCallback>,
    env: Omit<CBSRegisterArg, 'registerFunction'>,
) {
    registerCBS({
        ...env,
        registerFunction({ name, alias, callback }) {
            if (callback === 'doc_only') return
            matchers.set(name, callback)
            for (const key of alias) matchers.set(key, callback)
        },
    })
}

export type CBSRegistry = CBSRegisterArg & {
    registerReusable: (definition: CBSDefinition & { callback: RegisterCallback }) => void
}

export function registerCBS(arg: CBSRegisterArg) {
    const registeredNames = new Map<string, string>()
    const registerFunction: CBSRegisterArg['registerFunction'] = definition => {
        for (const name of [definition.name, ...definition.alias]) {
            const owner = registeredNames.get(name)
            if (owner) {
                throw new Error(`Duplicate CBS name or alias: ${name} (${owner}, ${definition.name})`)
            }
            registeredNames.set(name, definition.name)
        }
        return arg.registerFunction(definition)
    }

    // Only for commands stable within a synchronous parse. Keep one argument tuple per
    // command so loops over distinct inputs cannot retain every intermediate array.
    function registerReusable(definition: CBSDefinition & { callback: RegisterCallback }) {
        const { name, callback } = definition
        registerFunction({
            ...definition,
            callback(source, context, args, vars) {
                const cache = (context.cachedResults ??= new Map())
                const last = cache.get(name)
                if (last && last.args.length === args.length && args.every((arg, i) => arg === last.args[i])) {
                    return last.value
                }
                const value = callback(source, context, args, vars)
                if (typeof value === 'string') cache.set(name, { args, value })
                return value
            },
        })
    }

    const registry = { ...arg, registerFunction, registerReusable }
    registerCharacterCommands(registry)
    registerMessageTimeCommands(registry)
    registerChatCommands(registry)
    registerOperationCommands(registry)
    registerCollectionCommands(registry)
    registerAssetCommands(registry)
    registerHistoryCommands(registry)
    registerRangeCommands(registry)
    registerClockCommands(registry)
    registerModuleCommands(registry)
    registerAggregateCommands(registry)
    registerUtilityCommands(registry)
    registerRandomCommands(registry)
    registerOutputCommands(registry)
    registerSyntaxCommands(registry)
}

let cachedCBSDefinitions: readonly CBSDefinition[] | undefined

export function getCBSDefinitions(): readonly CBSDefinition[] {
    if (cachedCBSDefinitions) return cachedCBSDefinitions

    const definitions: CBSDefinition[] = []
    registerCBS({
        ...defaultCBSRegisterArg,
        registerFunction: definition => {
            definitions.push(definition)
        },
    })
    cachedCBSDefinitions = definitions
    return cachedCBSDefinitions
}

export type CBSCompletionEntry = {
    name: string
    hint: string
    detail: string
    deprecated: boolean
}

export function getCBSCompletionEntries(): CBSCompletionEntry[] {
    const entries = new Map<string, CBSCompletionEntry>()

    for (const definition of getCBSDefinitions()) {
        if (definition.internalOnly) continue
        for (const name of [definition.name, ...definition.alias]) {
            const isAlias = name !== definition.name
            if (!entries.has(name)) {
                entries.set(name, {
                    name,
                    hint: definition.hint ?? '',
                    detail: isAlias ? `alias of ${definition.name}` : definition.alias.join(', '),
                    deprecated: !!definition.deprecated,
                })
            }
            if (name.startsWith('#')) {
                const closingName = `/${name.slice(1)}`
                if (!entries.has(closingName)) {
                    entries.set(closingName, {
                        name: closingName,
                        hint: `Closes the ${name} block.`,
                        detail: `closes ${name}`,
                        deprecated: !!definition.deprecated,
                    })
                }
            }
        }
    }

    return [...entries.values()]
}
