import type { character, Chat, Database } from '../storage/database.svelte'
import { getCurrentCharacter, getDatabase, setDatabase, setDatabaseLite } from '../storage/database.svelte'
import { ensureDatabaseIds, ensureUniqueEntityIds } from '../id'
import { normalizeCharacterChats } from '../storage/chatNormalization'
import { normalizePresetTags } from '../preset/tags'
import { mergeWithConflictChoices } from '../storage/patchRebase'
import { createDelta } from '../../../shared/guardedDelta.mjs'
import { chatMetadataFields, runtimeOnlyChatFields } from '../../../shared/chatShape.mjs'
import { markChatWorkingCopyDirty, cloneChatValue } from '../storage/chatWorkingCopy'
import { getChatServerEtag, mergeHydratedChatWithMetadata, stubToPlaceholder, chatToStub } from '../storage/chatStorage'
import { initializeChatSelection, withChatSelection } from '../storage/chatSelection.svelte'
import { fetchNative } from '../network/nativeFetch'
import { globalFetch } from '../network/globalFetch'
import { readImage, saveAsset } from '../storage/assets'
import { requestImmediateSave } from '../storage/databaseSave.svelte'
import { DBState, selIdState } from '../stores.svelte'
import { SafeLocalStorage } from './pluginSafeClass'
import { pluginRuntime, type EditFunction, type ReplacerFunction, type ChatOutputListener } from './pluginRuntime'
import { handlePluginInstallViaPlugin, loadPlugins } from './plugins.svelte'
import {
  applyDatabasePatch,
  assertPatchTests,
  filterFields,
  partialKeysField,
  type DatabaseFieldFilter,
  type DatabasePatch,
} from './databaseFieldAccess'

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
        if (!hydrated) return chat
        if (!hydrated._placeholder) return mergeHydratedChatWithMetadata(hydrated, chat)
        return Array.isArray(chat.message) ? chat : stubToPlaceholder(chatToStub(chat))
      }),
    }
  })
}

function chatBodyChanged(previous: Chat | undefined, chat: Chat) {
  return (
    createDelta(previous, cloneChatValue(chat), {
      ignoredRootKeys: [...chatMetadataFields, ...runtimeOnlyChatFields],
    }).length > 0
  )
}

function* pairWithPreviousChats(previousCharacters: Map<string, character>, characters: character[]) {
  for (const character of characters) {
    const chats = new Map((previousCharacters.get(character.chaId)?.chats ?? []).map(chat => [chat.id, chat]))
    for (const chat of character.chats ?? []) yield { character, chat, previous: chats.get(chat.id) }
  }
}

/** An unloaded chat holds no real messages, so only its metadata can be written. */
function assertUnloadedChatsKept(previousCharacters: Map<string, character>, characters: character[]) {
  for (const { chat, previous } of pairWithPreviousChats(previousCharacters, characters)) {
    if (!chat._placeholder && !previous?._placeholder) continue
    if (!chat._placeholder || !previous?._placeholder || chatBodyChanged(previous, chat)) {
      throw new Error(
        'patchDatabase cannot write the messages or id of an unloaded chat: use getChatFromIndex and setChatToIndex',
      )
    }
  }
}

function markPluginChatChanges(previousCharacters: Map<string, character>, characters: character[]) {
  for (const { character, chat, previous } of pairWithPreviousChats(previousCharacters, characters)) {
    if (chat._placeholder || !Array.isArray(chat.message)) continue
    if (chatBodyChanged(previous, chat)) {
      markChatWorkingCopyDirty(character.chaId, chat.id, getChatServerEtag(character.chaId, chat.id))
    }
  }
}

/** Autosave only follows the open character. */
export function saveWrittenCharacters(characters: character[]) {
  void requestImmediateSave({ characterIds: characters.map(character => character.chaId) })
}

function applyDatabaseWrite(newDb: PluginDatabase, baseline: character[] | null, lite = false) {
  const db = getDatabase()
  if (Object.hasOwn(newDb, 'characters')) {
    for (const character of newDb.characters) initializeChatSelection(character, true)
    const current = new Map(db.characters.map(character => [character.chaId, character] as const))
    const characters = mergePluginCharacters(baseline, newDb.characters, cloneChatValue(db.characters))
    if (lite) {
      ensureDatabaseIds({ characters })
      for (const character of characters) normalizeCharacterChats(character)
    }
    markPluginChatChanges(current, characters)
    db.characters = characters
    saveWrittenCharacters(characters)
  }
  for (const key of Object.keys(newDb)) {
    if (key === 'characters') continue
    if (allowedDbKeys.includes(key)) db[key] = newDb[key]
    else (db.pluginCustomStorage ??= {})[key] = newDb[key]
  }
  return db
}

export const createPluginApis = (pluginName: string) => {
  let characterSnapshot: character[] | null = null
  const characterReads = new Map<string, character>()
  return {
    getDatabaseSnapshot: (includeOnly: string[] | 'all' = 'all', filter: DatabaseFieldFilter = {}) => {
      const db = getDatabase()
      const result: PluginDatabase = {}
      const partialKeys: string[] = []
      for (const key of allowedDbKeys) {
        if (includeOnly !== 'all' && !includeOnly.includes(key)) continue
        const source = key === 'characters' ? (db.characters ?? []).map(withChatSelection) : db[key]
        const value = filterFields(key, source, filter)
        if (value !== source) partialKeys.push(key)
        result[key] = $state.snapshot(value)
      }
      if (partialKeys.length) result[partialKeysField] = partialKeys
      if (result.characters && !partialKeys.includes('characters')) {
        characterSnapshot = cloneChatValue(result.characters)
      }
      return result
    },
    patchDatabase: ({ tests, writes }: DatabasePatch) => {
      const db = getDatabase()
      if (tests.length) {
        const needsSelection = tests.some(({ path }) => path[0] === 'characters')
        assertPatchTests(needsSelection ? { ...db, characters: db.characters.map(withChatSelection) } : db, tests)
      }
      if (!writes.length) return true
      const indexes = new Set(writes.flatMap(({ path }) => (path[0] === 'characters' ? [path[1]] : [])))
      const writtenCharacters = () =>
        indexes.has(undefined) ? db.characters : db.characters.filter((_, i) => indexes.has(i))
      const current = new Map(writtenCharacters().map(character => [character.chaId, cloneChatValue(character)]))
      const characters = applyDatabasePatch(db, writes, () => {
        const characters = writtenCharacters()
        assertUnloadedChatsKept(current, characters)
        if (writes.some(({ path }) => path[0] === 'modules')) ensureUniqueEntityIds(db.modules)
        for (const character of characters) initializeChatSelection(character, true)
        setDatabaseLite(db)
        markPluginChatChanges(current, characters)
        return characters
      })
      if (indexes.size) saveWrittenCharacters(characters)
      return true
    },
    risuFetch: globalFetch,
    nativeFetch: fetchNative,
    getArg: (arg: string) => {
      const db = getDatabase()
      const [name, realArg] = arg.split('::')
      for (const plugin of db.plugins) {
        if (plugin.name === name) return plugin.realArg[realArg]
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
        if (plugin.name === name) plugin.realArg[realArg] = value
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
      normalizePresetTags(newDb.modules)
      normalizePresetTags(newDb.personas)
      DBState.db = applyDatabaseWrite(newDb, characterSnapshot, true)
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
      if (path.startsWith('assets/')) path = path.slice(7)
      if (path.includes('/') || path.includes('\\')) {
        throw new Error("readImage path cannot contain '/' or '\\' for security reasons, except assets/ prefix.")
      }
      return readImage('assets/' + path)
    },
    saveAsset: (data: Uint8Array) => {
      return saveAsset(data)
    },
  }
}
