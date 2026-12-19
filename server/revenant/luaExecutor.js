import { cloneJson } from '../../shared/guardedDelta.mjs'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { LuaFactory } from 'wasmoon'
import { resolveReplayAction } from './replayAction.js'

import { wrapRevenantLua } from '../../src/ts/process/revenant/postprocess/luaWrapper.ts'
import { setChatVarOf } from '../../src/ts/parser/chatVarCore.ts'
import {
  createRevenantRenderer,
  revenantChatVariable,
  revenantGlobalVariable,
  revenantBoundPersona,
} from '../../src/ts/process/revenant/postprocess/headlessParser.ts'
import {
  invokeLuaMode,
  luaLoreBooksResult,
  registerLuaCoreApis,
  registerLuaEffectApis,
  upsertLuaLocalLore,
} from '../../src/ts/process/luaCore.ts'
import { mountLuaModule, patchLuaMarshaling, prepareLuaEngine, runLuaSource } from '../../src/ts/process/luaBytecode.ts'
import { parseImageGenerationOptions } from '../../src/ts/imageGeneration/options.ts'
import {
  normalizeLuaLlmPrompt,
  luaLlmResult,
  normalizeLuaLlmResult,
  parseLuaLlmOptions,
  resolveLuaAxLlmMode,
  serializeLuaLlmResult,
} from '../../src/ts/process/luaLlmCore.ts'
const luaLlmError = message => JSON.stringify(luaLlmResult(false, message, true))
let factoryPromise

async function getFactory() {
  if (!factoryPromise) {
    factoryPromise = (async () => {
      const factory = new LuaFactory()
      await patchLuaMarshaling(factory)
      await mountLuaModule(
        factory,
        'json.lua',
        fs.readFileSync(path.join(process.cwd(), 'dist', 'lua', 'json.lua'), 'utf8'),
      )
      return factory
    })()
  }
  return factoryPromise
}

async function executeRevenantLua(options) {
  const { code, mode, recipe, responses = {}, meta = {}, actionNamespace = 'lua' } = options
  let data = options.data
  let chat = cloneJson(options.chat || recipe.chat)
  const foregroundEffects = []
  const mutations = {}
  const lowLevelAccess = options.lowLevelAccess ?? recipe.character?.lowLevelAccess === true
  let stopped = false
  let callIndex = 0
  let pendingClientAction
  const accessKey = 'revenant-server'
  const action = (kind, payload) => {
    const rawActionId = `${actionNamespace}.${kind}:${callIndex++}`
    const result = resolveReplayAction(responses, rawActionId, kind, payload)
    if (result.available) return result.value
    pendingClientAction ||= result.action
    throw new Error('Revenant action requires client execution')
  }
  const mainProvider = {
    backend: recipe.providerBackend,
    modelPreset: recipe.modelPreset,
  }
  const moduleProvider = recipe.moduleProviders?.[options.moduleId]
  const providerFor = mode => {
    if (moduleProvider) return moduleProvider
    return mode === 'model' ? mainProvider : recipe.auxProviders?.[mode]
  }
  const factory = await getFactory()
  const engine = await factory.createEngine({ injectObjects: true, enableProxy: false, functionTimeout: 5000 })
  const apis = new Map()
  const declare = (name, fn) => apis.set(name, fn)
  let renderer
  const render = value => (renderer ??= createRevenantRenderer(recipe, chat))(value)
  const effectHandlers = {}
  const addEffect = (name, handler) => {
    effectHandlers[name] = handler
  }
  registerLuaCoreApis(declare, () => ({
    canSetVariable: () => true,
    canMutate: () => true,
    getChat: () => chat,
    getCharacter: () => recipe.character,
    getVar: key => revenantChatVariable(recipe, chat, key, 'null'),
    setVar: (key, value) => setChatVarOf(chat, key, value),
    getGlobalVar: key => revenantGlobalVariable(recipe, key, 'null'),
    stop: () => {
      stopped = true
    },
    render,
    markCharacterMutation: (field, value) => {
      renderer = undefined
      mutations.character ||= {}
      mutations.character[field] = value
    },
  }))
  registerLuaEffectApis(declare, () => ({
    canUseSafeApi: () => true,
    canUseLowLevelApi: () => lowLevelAccess,
    invoke: (name, args) => effectHandlers[name](...args),
  }))
  addEffect('alertError', (_id, value) => {
    foregroundEffects.push({ kind: 'alert', level: 'error', message: String(value) })
  })
  addEffect('alertNormal', (_id, value) => {
    foregroundEffects.push({ kind: 'alert', level: 'normal', message: String(value) })
  })
  addEffect('alertInput', (_id, value, defaultValue) =>
    action('ui.input', {
      message: String(value),
      ...(typeof defaultValue === 'string' ? { defaultValue } : {}),
    }),
  )
  addEffect('alertSelect', (_id, values) => action('ui.select', { options: [...values] }))
  addEffect('alertConfirm', (_id, value) => action('ui.confirm', { message: String(value) }))
  addEffect('getTokens', async (_id, value) => action('utility.tokenize', { text: String(value) }))
  addEffect('sleep', (_id, time) => delay(Math.max(0, Number(time) || 0), true))
  addEffect('logMain', value => {
    foregroundEffects.push({ kind: 'log', value: String(value) })
  })
  addEffect('reloadDisplay', () => {
    foregroundEffects.push({ kind: 'reload.display' })
  })
  addEffect('reloadChat', (_id, index) => {
    foregroundEffects.push({ kind: 'reload.chat', index: Number(index) || 0 })
  })
  addEffect('similarity', async (_id, source, values) =>
    action('utility.similarity-list', {
      source: String(source),
      values: values ? [...values].map(String) : [],
    }),
  )
  addEffect('LLMMain', async (_id, prompt, useMultimodal, llmOptions) => {
    const provider = providerFor('model')
    const result = action('provider.llm', {
      backend: provider.backend,
      modelPreset: provider.modelPreset,
      prompt: normalizeLuaLlmPrompt(prompt),
      useMultimodal: useMultimodal === true,
      options: parseLuaLlmOptions(llmOptions),
    })
    return serializeLuaLlmResult(result)
  })
  addEffect('axLLMMain', async (_id, prompt, useMultimodal, llmOptions) => {
    const options = parseLuaLlmOptions(llmOptions)
    let mode
    try {
      mode = resolveLuaAxLlmMode(options)
    } catch (error) {
      return luaLlmError(error instanceof Error ? error.message : String(error))
    }
    const provider = providerFor(mode)
    if (!provider?.modelPreset) return luaLlmError(`No auxiliary provider is configured for mode: ${mode}`)
    const result = action('provider.axllm', {
      backend: provider.backend,
      modelPreset: provider.modelPreset,
      mode,
      prompt: normalizeLuaLlmPrompt(prompt),
      useMultimodal: useMultimodal === true,
      options,
    })
    return serializeLuaLlmResult(result)
  })
  addEffect('simpleLLM', async (_id, prompt) => {
    return normalizeLuaLlmResult(
      action('provider.simplellm', {
        backend: recipe.providerBackend,
        modelPreset: recipe.modelPreset,
        prompt: String(prompt),
      }),
    )
  })
  addEffect('request', async (_id, url) => action('network.request', { url: String(url) }))
  addEffect('generateImage', async (_id, prompt, negativePrompt = '', rawOptions) => {
    let options
    try {
      options = parseImageGenerationOptions(rawOptions)
    } catch (error) {
      return 'Error: ' + (error instanceof Error ? error.message : String(error))
    }
    return action('image.generate', {
      prompt: String(prompt),
      negativePrompt: String(negativePrompt),
      ...options,
    })
  })
  addEffect('getCharacterImageMain', async () => action('asset.character-image', {}))
  addEffect('getPersonaImageMain', async () => action('asset.persona-image', {}))
  // Unbound chats read the live persona fields, as the browser's getUserName/getPersonaPrompt do.
  addEffect('getPersonaName', () => revenantBoundPersona(recipe, chat)?.name ?? recipe.database.username ?? 'User')
  addEffect('getPersonaDescription', () =>
    render(revenantBoundPersona(recipe, chat)?.personaPrompt ?? recipe.database.personaPrompt ?? ''),
  )
  addEffect('getLoreBooksMain', (_id, search, asTable) =>
    luaLoreBooksResult(
      [chat.localLore ?? [], recipe.character.globalLore ?? [], ...recipe.modules.map(module => module.lorebook ?? [])],
      search,
      render,
      asTable,
    ),
  )
  addEffect('upsertLocalLoreBook', (_id, name, content, options) => {
    upsertLuaLocalLore(chat, name, content, options)
  })
  addEffect('loadLoreBooksMain', async (_id, reserve) => action('utility.lua-load-lorebooks', { reserve }))
  addEffect('hash', async (_id, value) => crypto.createHash('sha256').update(String(value)).digest('hex'))
  try {
    await prepareLuaEngine(engine, apis)
    await runLuaSource(engine, wrapRevenantLua(code))
    const invoked = await invokeLuaMode(engine.global, mode, accessKey, data, meta)
    data = invoked.data
    if (invoked.result === false) stopped = true
  } catch (error) {
    if (!pendingClientAction) throw error
  } finally {
    engine.global.close()
  }
  return {
    status: pendingClientAction ? 'waiting_client' : 'completed',
    ...(pendingClientAction ? { action: pendingClientAction } : {}),
    data,
    chat,
    stopped,
    foregroundEffects,
    ...(Object.keys(mutations).length > 0 ? { mutations } : {}),
  }
}

export { executeRevenantLua }
