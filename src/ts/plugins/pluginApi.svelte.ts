import type { character, Database } from '../storage/database.svelte'
import { getCurrentCharacter, getDatabase, setDatabase, setDatabaseLite } from '../storage/database.svelte'
import { mergeWithConflictChoices } from '../storage/patchRebase'
import { createDelta } from '../../../shared/guardedDelta.mjs'
import { chatMetadataFields, runtimeOnlyChatFields } from '../../../shared/chatShape.mjs'
import { markChatWorkingCopyDirty, cloneChatValue } from '../storage/chatWorkingCopy'
import { getChatServerEtag, mergeHydratedChatWithMetadata } from '../storage/chatStorage'
import { initializeChatSelection, withChatSelection } from '../storage/chatSelection.svelte'
import { fetchNative, globalFetch, readImage, saveAsset } from '../globalApi.svelte'
import { DBState, selIdState } from '../stores.svelte'
import type { ScriptMode } from '../process/scripts'
import { SafeLocalStorage } from './pluginSafeClass'
import { pluginRuntime, type EditFunction, type ReplacerFunction, type ChatOutputListener } from './pluginRuntime'
import { handlePluginInstallViaPlugin, loadPlugins } from './plugins.svelte'

type PluginDatabase = Record<string, unknown> & {
    characters?: character[]
    plugins?: (Pick<Database['plugins'][number], 'name' | 'script'> & {
        version?: string | number
        enabled?: boolean
    })[]
}

export const allowedDbKeys = [
    'characters',
    'modules',
    'enabledModules',
    'moduleIntergration',
    'pluginV2',
    'personas',
    'plugins',
    'pluginCustomStorage',
    'temperature',
    'maxContext',
    'maxResponse',
    'frequencyPenalty',
    'PresensePenalty',
    'theme',
    'textTheme',
    'lineHeight',
    'seperateModelsForAxModels',
    'seperateModels',
    'customCSS',
    'guiHTML',
    'colorSchemeName',
    'selectedPersona',
    'characterOrder',
]

function mergePluginCharacters(baseline: character[] | null, incoming: character[], current: character[]) {
    if (baseline) return mergeWithConflictChoices(baseline, incoming, current, () => 'server')
    const byId = new Map(current.map(character => [character.chaId, character]))
    return incoming.map(character => {
        const live = byId.get(character.chaId)
        if (!live) return character
        const chats = new Map((live.chats ?? []).map(chat => [chat.id, chat]))
        return {
            ...character,
            chats: (character.chats ?? []).map(chat => {
                const hydrated = chats.get(chat.id)
                return hydrated && !hydrated._placeholder ? mergeHydratedChatWithMetadata(hydrated, chat) : chat
            }),
        }
    })
}

function markPluginChatChanges(currentCharacters: Map<string, character>, nextCharacters: character[]) {
    for (const character of nextCharacters) {
        const previous = currentCharacters.get(character.chaId)
        const chats = new Map((previous?.chats ?? []).map(chat => [chat.id, chat]))
        for (const chat of character.chats ?? []) {
            if (chat._placeholder || !Array.isArray(chat.message)) continue
            if (
                createDelta(chats.get(chat.id), cloneChatValue(chat), {
                    ignoredRootKeys: [...chatMetadataFields, ...runtimeOnlyChatFields],
                }).length
            )
                markChatWorkingCopyDirty(character.chaId, chat.id, getChatServerEtag(character.chaId, chat.id))
        }
    }
}

function applyDatabaseWrite(newDb: PluginDatabase, baseline: character[] | null) {
    newDb.characters?.forEach(character => initializeChatSelection(character, true))
    const db = getDatabase()
    db.pluginCustomStorage ??= {}
    const currentCharacters = new Map((db.characters ?? []).map(character => [character.chaId, character]))
    for (const key of Object.keys(newDb)) {
        if (allowedDbKeys.includes(key)) {
            db[key] =
                key === 'characters'
                    ? mergePluginCharacters(baseline, newDb.characters, cloneChatValue(db.characters ?? []))
                    : newDb[key]
        } else {
            db.pluginCustomStorage[key] = newDb[key]
        }
    }
    if (Object.hasOwn(newDb, 'characters')) markPluginChatChanges(currentCharacters, db.characters)
    return db
}

export const createPluginApis = (pluginName: string) => {
    let characterSnapshot: character[] | null = null
    const characterReads = new Map<string, character>()
    return {
        getDatabaseSnapshot: (includeOnly: string[] | 'all' = 'all') => {
            const result: PluginDatabase = {}
            for (const key of allowedDbKeys) {
                if (includeOnly !== 'all' && !includeOnly.includes(key)) continue
                const value = $state.snapshot(getDatabase()[key])
                result[key] = key === 'characters' ? (value ?? []).map(withChatSelection) : value
            }
            if (result.characters) characterSnapshot = cloneChatValue(result.characters)
            return result
        },
        risuFetch: globalFetch,
        nativeFetch: fetchNative,
        getArg: (arg: string) => {
            const db = getDatabase()
            const [name, realArg] = arg.split('::')
            for (const plugin of db.plugins) {
                if (plugin.name === name) {
                    return plugin.realArg[realArg]
                }
            }
        },
        getChar: () => {
            const character = withChatSelection(getCurrentCharacter({ snapshot: true }))
            characterReads.set(character.chaId, cloneChatValue(character))
            return character
        },
        setChar: (char: character) => {
            initializeChatSelection(char, true)
            const db = getDatabase()
            const charid = selIdState.selId
            const current = cloneChatValue(db.characters[charid])
            const baseline = characterReads.get(char.chaId)
            db.characters[charid] = mergePluginCharacters(baseline ? [baseline] : null, [char], [current])[0]
            markPluginChatChanges(new Map([[current.chaId, current]]), [db.characters[charid]])
            setDatabaseLite(db)
        },
        addRisuScriptHandler: (name: ScriptMode, func: EditFunction) => {
            if (pluginRuntime['edit' + name]) {
                pluginRuntime['edit' + name].add(func)
            } else {
                throw `script handler named ${name} not found`
            }
        },
        removeRisuScriptHandler: (name: ScriptMode, func: EditFunction) => {
            if (pluginRuntime['edit' + name]) {
                pluginRuntime['edit' + name].delete(func)
            } else {
                throw `script handler named ${name} not found`
            }
        },
        addRisuReplacer: (name: string, func: ReplacerFunction) => {
            if (pluginRuntime['replacer' + name]) {
                pluginRuntime['replacer' + name].add(func)
            } else {
                throw `replacer handler named ${name} not found`
            }
        },
        removeRisuReplacer: (name: string, func: ReplacerFunction) => {
            if (pluginRuntime['replacer' + name]) {
                pluginRuntime['replacer' + name].delete(func)
            } else {
                throw `replacer handler named ${name} not found`
            }
        },
        addRisuChatListener: (mode: string, func: ChatOutputListener) => {
            if (mode !== 'output') throw `chat listener mode ${mode} not found`
            pluginRuntime.chatOutput.add(func)
        },
        removeRisuChatListener: (mode: string, func: ChatOutputListener) => {
            if (mode !== 'output') throw `chat listener mode ${mode} not found`
            pluginRuntime.chatOutput.delete(func)
        },
        setArg: (arg: string, value: string | number) => {
            const db = getDatabase()
            const [name, realArg] = arg.split('::')
            for (const plugin of db.plugins) {
                if (plugin.name === name) {
                    plugin.realArg[realArg] = value
                }
            }
        },
        safeLocalStorage: new SafeLocalStorage(pluginName),
        pluginStorage: {
            getItem: (key: string) => {
                return $state.snapshot(getDatabase().pluginCustomStorage?.[key]) ?? null
            },
            setItem: (key: string, value: string) => {
                const db = getDatabase()
                db.pluginCustomStorage ??= {}
                db.pluginCustomStorage[key] = value
            },
            removeItem: (key: string) => {
                delete getDatabase().pluginCustomStorage?.[key]
            },
            clear: () => {
                const db = getDatabase()
                db.pluginCustomStorage = {}
            },
            key: (index: number) => {
                return Object.keys(getDatabase().pluginCustomStorage ?? {})[index] ?? null
            },
            keys: () => {
                return Object.keys(getDatabase().pluginCustomStorage ?? {})
            },
            length: () => {
                return Object.keys(getDatabase().pluginCustomStorage ?? {}).length
            },
        },
        setDatabaseLite: (newDb: PluginDatabase) => {
            DBState.db = applyDatabaseWrite(newDb, characterSnapshot)
        },
        setDatabase: async (newDb: PluginDatabase) => {
            if (Object.hasOwn(newDb, 'plugins')) {
                const approvedPlugins = await handlePluginInstallViaPlugin(newDb.plugins as Database['plugins'])
                const mergedPlugins = [...(getDatabase().plugins ?? [])]
                for (const approved of approvedPlugins) {
                    const index = mergedPlugins.findIndex(plugin => plugin.name === approved.name)
                    if (index !== -1) {
                        mergedPlugins[index] = approved
                    } else {
                        mergedPlugins.push(approved)
                    }
                }
                newDb.plugins = mergedPlugins
            }
            setDatabase(applyDatabaseWrite(newDb, characterSnapshot))
        },
        loadPlugins: loadPlugins,
        readImage: (path: string) => {
            if (path.startsWith('assets/')) {
                path = path.slice(7)
            }
            if (path.includes('/') || path.includes('\\')) {
                throw new Error(
                    "readImage path cannot contain '/' or '\\' for security reasons, except assets/ prefix.",
                )
            }
            return readImage('assets/' + path)
        },
        saveAsset: (data: Uint8Array) => {
            return saveAsset(data)
        },
    }
}
