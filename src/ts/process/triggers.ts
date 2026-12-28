import { isDebugEnabled } from 'src/ts/debug'
import { parseChatMLCore } from '../parser/chatMLCore'
import { chatCbsParser } from '../parser/cbsParser'
import { resolveChatVar, setChatVarOf } from '../parser/chatVarCore'
import { getDatabase, type Chat, type character } from '../storage/database.svelte'
import { getChatDatabase } from '../storage/chatPromptState.svelte'
import { tokenize } from '../tokenizer'
import { getModuleTriggers } from './modules'
import { invalidateChatMessageRender, invalidateDisplay, triggerRuntime } from '../stores.svelte'
import { resolveTriggerOrigin } from './triggerOrigin'
import { processMultiCommand } from './command'
import { parseKeyValue, sleep } from '../util'
import { alertInput, alertNormal, alertSelect, notifyError } from '../alert.svelte'
import type { OpenAIChat } from './index.svelte'
import type { additonalSysPrompt, triggerEffect, triggerscript } from './triggerTypes'
import { rankBySimilarity } from './memory/similarity'
import { requestChatData } from './request/request'
import { collectStreamingText } from './request/shared'
import { generateImageThroughWorkflow } from './revenant/workflow/imageWorkflow'
import { runScripted } from './scriptings'
import type { TriggerV2Effect } from './triggerV2Core'
import { evaluateTriggerConditions, type TriggerConditionLike } from './triggerConditionCore'
import { runRevenantTriggerProgram } from './revenant/trigger/runtime'

const safeSubset = [
  'v2SetVar',
  'v2IfAdvanced',
  'v2Else',
  'v2EndIndent',
  'v2LoopNTimes',
  'v2BreakLoop',
  'v2ConsoleLog',
  'v2StopTrigger',
  'v2Random',
  'v2ExtractRegex',
  'v2RegexTest',
  'v2GetCharAt',
  'v2GetCharCount',
  'v2ToLowerCase',
  'v2ToUpperCase',
  'v2SetCharAt',
  'v2SplitString',
  'v2JoinArrayVar',
  'v2ConcatString',
  'v2MakeArrayVar',
  'v2GetArrayVarLength',
  'v2GetArrayVar',
  'v2SetArrayVar',
  'v2PushArrayVar',
  'v2PopArrayVar',
  'v2ShiftArrayVar',
  'v2UnshiftArrayVar',
  'v2SpliceArrayVar',
  'v2SliceArrayVar',
  'v2GetIndexOfValueInArrayVar',
  'v2RemoveIndexFromArrayVar',
  'v2Calculate',
  'v2Comment',
  'v2DeclareLocalVar',
]

const displayStateEffects = ['v2GetDisplayState', 'v2SetDisplayState']
const requestStateEffects = [
  'v2GetRequestState',
  'v2SetRequestState',
  'v2GetRequestStateRole',
  'v2SetRequestStateRole',
  'v2GetRequestStateLength',
]
// The runtime needs prompt or display data that only display and request runs provide.
const displayOnlyEffects = new Set([...displayStateEffects, ...requestStateEffects])
export const displayAllowList = [...displayStateEffects, ...safeSubset]
export const requestAllowList = [...requestStateEffects, ...safeSubset]

const isLuaTrigger = (trigger: triggerscript) => trigger.effect[0]?.type === 'triggerlua'
// Lua triggers can run in any mode.
const runsInMode = (trigger: triggerscript, mode: triggerscript['type']) =>
  isLuaTrigger(trigger) || trigger.type === mode

export function hasTriggerForMode(char: character, chat: Chat, mode: triggerscript['type']) {
  return [...char.triggerscript, ...getModuleTriggers(char, chat)].some(trigger => runsInMode(trigger, mode))
}

export async function runTrigger(
  char: character,
  mode: triggerscript['type'],
  arg: {
    chat: Chat
    recursiveCount?: number
    additonalSysPrompt?: additonalSysPrompt
    stopSending?: boolean
    manualName?: string
    triggerId?: string
    displayMode?: boolean
    displayData?: string
    tempVars?: Record<string, string>
  },
) {
  arg.recursiveCount ??= 0
  const triggers: triggerscript[] = [
    ...char.triggerscript.map(trigger => ({ ...trigger, lowLevelAccess: char.lowLevelAccess ?? false })),
    ...getModuleTriggers(char, arg.chat),
  ]
  // An unmatched manual run still publishes its trigger ID to display triggers.
  if (triggers.length === 0 || (mode !== 'manual' && !triggers.some(trigger => runsInMode(trigger, mode)))) return null
  if (!arg.displayMode) char = { ...char, globalLore: structuredClone(char.globalLore) }
  let varChanged = false
  let stopSending = arg.stopSending ?? false
  let sendAIprompt = false
  const origin = { characterId: char.chaId, chatId: arg.chat.id }
  let additonalSysPrompt: additonalSysPrompt = arg.additonalSysPrompt ?? {
    start: '',
    historyend: '',
    promptend: '',
  }
  const db = getDatabase()
  const defaultVariables = parseKeyValue(char.defaultVariables).concat(
    parseKeyValue(getChatDatabase(arg.chat).templateDefaultVariables),
  )
  let chat = arg.displayMode ? arg.chat : structuredClone(arg.chat)
  const tempVars: Record<string, string> = arg.tempVars ?? {}
  const previousTriggerId = triggerRuntime.currentTriggerId
  const shouldSetTriggerId = !arg.displayMode && mode !== 'display'
  if (shouldSetTriggerId) triggerRuntime.currentTriggerId = arg.triggerId || null
  const restoreTriggerId = () => {
    if (shouldSetTriggerId && mode !== 'manual') triggerRuntime.currentTriggerId = previousTriggerId
  }
  const storedChat = () => resolveTriggerOrigin(origin)?.chat
  const parse = chatCbsParser(char, () => (arg.displayMode ? chat : (storedChat() ?? chat)))
  const render = (value: unknown) => parse(String(value ?? ''), { chara: char })
  const read = (value: string, type: string) => (type === 'value' ? render(value) : getVar(render(value)))

  // Local variables are keyed by the indent that declared them; inner blocks see outer ones.
  const localVars: Record<number, Record<string, string>> = {}
  let currentIndent = 0

  function findLocalIndent(key: string) {
    for (let indent = currentIndent; indent >= 0; indent--) {
      if (localVars[indent]?.[key] !== undefined) return indent
    }
    return -1
  }

  function getVar(key: string) {
    const localIndent = findLocalIndent(key)
    if (localIndent >= 0) return localVars[localIndent][key]
    return resolveChatVar(chat, key, () => defaultVariables, arg.displayMode ? tempVars[key] : undefined)
  }

  function setVar(key: string, value: string | undefined): boolean {
    if (arg.displayMode) {
      if (tempVars[key] === value) return false
      tempVars[key] = value
      return true
    }
    const localIndent = findLocalIndent(key)
    if (localIndent >= 0) {
      if (localVars[localIndent][key] === (value ?? 'null')) return false
      localVars[localIndent][key] = value ?? 'null'
      return true
    }
    if (!setChatVarOf(chat, key, value)) return false
    varChanged = true
    const currentChat = storedChat()
    if (currentChat) currentChat.scriptstate = chat.scriptstate
    return true
  }

  // Commands and tools edit the live chat between trigger steps.
  async function withStoredChat<T>(run: () => Promise<T>): Promise<T> {
    const stored = storedChat()
    if (stored) Object.assign(stored, structuredClone(chat))
    const result = await run()
    const edited = storedChat()
    if (edited) chat = structuredClone(edited)
    return result
  }

  function runDisplayOnlyEffect(effect: triggerEffect) {
    switch (effect.type) {
      case 'v2GetDisplayState':
        setVar(render(effect.outputVar), arg.displayData ?? 'null')
        return
      case 'v2SetDisplayState':
        arg.displayData = read(effect.value, effect.valueType)
        return
    }
    const messages = JSON.parse(arg.displayData) as OpenAIChat[]
    switch (effect.type) {
      case 'v2GetRequestStateLength':
        setVar(render(effect.outputVar), messages.length.toString())
        return
      case 'v2GetRequestState':
      case 'v2GetRequestStateRole': {
        const message = messages?.[Number(read(effect.index, effect.indexType))]
        const value = effect.type === 'v2GetRequestState' ? message?.content : message?.role
        setVar(render(effect.outputVar), value ?? 'null')
        return
      }
      case 'v2SetRequestState':
      case 'v2SetRequestStateRole': {
        const message = messages[Number(read(effect.index, effect.indexType))]
        const value = read(effect.value, effect.valueType)
        if (effect.type === 'v2SetRequestState') {
          message.content = value
        } else if (value === 'user' || value === 'assistant' || value === 'system') message.role = value
        arg.displayData = JSON.stringify(messages)
      }
    }
  }
  for (const trigger of triggers) {
    if (arg.manualName ? !isLuaTrigger(trigger) && trigger.comment !== arg.manualName : !runsInMode(trigger, mode)) {
      continue
    }
    const pass = evaluateTriggerConditions({
      conditions: trigger.conditions as unknown as TriggerConditionLike[],
      getVar,
      render,
      messages: chat.message,
    })
    if (!pass) continue
    const coreChat = {
      get id() {
        return chat.id
      },
      get fmIndex() {
        return chat.fmIndex
      },
      get note() {
        return chat.note
      },
      set note(value: string | undefined) {
        chat.note = value
      },
      get message() {
        return chat.message
      },
      set message(value) {
        chat.message = value as Chat['message']
      },
    }
    // Read-only display effects can safely use the live database.
    const databaseDraft = arg.displayMode
      ? db
      : {
          ...db,
          personas: db.personas?.map(persona => ({ ...persona })),
        }
    let abortRun = false
    await runRevenantTriggerProgram({
      effects: trigger.effect as unknown as TriggerV2Effect[],
      core: {
        render,
        getVar,
        setVar,
        declareLocal: (key, value, indent) => {
          ;(localVars[indent] ??= {})[key] = value
        },
        clearLocals: fromIndent => {
          for (const indent in localVars) {
            if (Number(indent) >= fromIndent) delete localVars[indent]
          }
        },
        chat: coreChat,
        character: char,
        database: databaseDraft,
        globalVar: key => getChatDatabase(chat).globalChatVariables?.[key] ?? 'null',
      },
      lowLevelAccess: trigger.lowLevelAccess === true,
      shouldExecute: effect =>
        mode === 'display'
          ? displayAllowList.includes(String(effect.type))
          : mode === 'request'
            ? requestAllowList.includes(String(effect.type))
            : true,
      onIndent: indent => {
        currentIndent = indent
      },
      onMutations: mutations => {
        if (arg.displayMode) return
        const currentCharacter = resolveTriggerOrigin(origin)?.character
        if (mutations.character && currentCharacter) {
          Object.assign(currentCharacter, mutations.character)
        }
        if (mutations.database) Object.assign(db, mutations.database)
      },
      onLoopYield: async () => {
        await sleep(1)
      },
      executeAction: async triggerAction => {
        const payload = triggerAction.payload
        switch (triggerAction.kind) {
          case 'log':
            if (isDebugEnabled()) console.debug(payload.value)
            break
          case 'prompt.append':
            additonalSysPrompt[payload.location as keyof additonalSysPrompt] += `${payload.value}\n\n`
            break
          case 'prompt.stop':
            stopSending = true
            break
          case 'chat.resend':
            sendAIprompt = true
            break
          case 'trigger.run': {
            if (arg.recursiveCount < 10 || trigger.lowLevelAccess) {
              arg.recursiveCount++
              const result = await runTrigger(char, 'manual', {
                chat,
                recursiveCount: arg.recursiveCount,
                additonalSysPrompt,
                stopSending,
                manualName: String(payload.target ?? ''),
              })
              if (result) {
                additonalSysPrompt = result.additonalSysPrompt
                chat = result.chat
                stopSending = result.stopSending
              }
            }
            break
          }
          case 'ui.command':
            await withStoredChat(() => processMultiCommand(String(payload.command ?? ''), origin))
            break
          case 'ui.alert':
            alertNormal(String(payload.message ?? ''))
            break
          case 'ui.input':
            return alertInput(String(payload.message ?? ''))
          case 'ui.select':
            return alertSelect(
              Array.isArray(payload.options) ? payload.options.map(String) : [],
              String(payload.message ?? ''),
            )
          case 'ui.reload-display':
            invalidateDisplay()
            break
          case 'ui.reload-chat':
            invalidateChatMessageRender(Number(payload.index) || 0)
            break
          case 'utility.wait':
            await sleep(Number(payload.durationMs) || 0)
            break
          case 'utility.similarity':
            return rankBySimilarity(
              String(payload.source ?? ''),
              Array.isArray(payload.values) ? payload.values.map(String) : [],
            )
          case 'utility.tokenize':
            return tokenize(String(payload.text ?? ''), chat)
          case 'image.generate': {
            try {
              return await generateImageThroughWorkflow({
                characterId: char.chaId,
                roomId: chat.id,
                prompt: String(payload.prompt ?? ''),
                negativePrompt: String(payload.negativePrompt ?? ''),
              })
            } catch (error) {
              notifyError(error)
              return undefined
            }
          }
          case 'provider.llm': {
            const prompt = String(payload.prompt ?? '')
            const promptBody = parseChatMLCore(prompt, render) || [{ role: 'user', content: prompt }]
            return withStoredChat(async () => {
              const result = await requestChatData(
                {
                  formated: promptBody,
                  bias: {},
                  currentChar: char,
                  currentChat: chat,
                  useStreaming: payload.streaming === true,
                  moduleId: trigger.moduleId,
                },
                payload.mode as 'model' | 'submodel',
              )
              if (result.type === 'streaming') {
                return { success: true, result: await collectStreamingText(result.result) }
              }
              return { success: result.type === 'success', result: result.result }
            })
          }
        }
        return undefined
      },
      executeUnhandled: async effect => {
        const browserEffect = effect as unknown as triggerEffect
        if (browserEffect.type === 'triggerlua') {
          const triggerCodeResult = await runScripted(browserEffect.code, {
            lowLevelAccess: trigger.lowLevelAccess,
            mode: mode === 'manual' ? arg.manualName : mode,
            setVar,
            getVar,
            char,
            chat,
            moduleId: trigger.moduleId,
          })
          if (triggerCodeResult.stopSending) stopSending = true
          return
        }
        if (!displayOnlyEffects.has(browserEffect.type)) return
        if (!arg.displayMode) {
          abortRun = true
          return { stop: true }
        }
        runDisplayOnlyEffect(browserEffect)
      },
    })
    if (abortRun) {
      restoreTriggerId()
      return
    }
  }
  let tokens = 0
  for (const text of Object.values(additonalSysPrompt)) {
    if (text) tokens += await tokenize(text, chat)
  }
  if (varChanged) invalidateDisplay()
  restoreTriggerId()
  return {
    additonalSysPrompt,
    chat,
    tokens,
    stopSending,
    sendAIprompt,
    displayData: arg.displayData,
    tempVars: arg.tempVars,
  }
}
