import type { LuaApiHandler } from './luaCore.ts'
import { isDebugEnabled } from 'src/ts/debug'
import { getChatVarOf, getGlobalChatVar, setChatVarOf } from '../parser/chatVar.svelte'
import type { simpleCharacterArgument } from '../parser/types'
import { risuChatParser } from '../parser/cbsParser'
import { sha256Hex } from 'src/ts/hash'
import { LuaEngine, LuaFactory } from 'wasmoon'
import luaWasmUrl from 'wasmoon/dist/glue.wasm?url'
import {
    getCurrentCharacter,
    getCurrentChat,
    getDatabase,
    type Chat,
    type character,
    type triggerscript,
} from '../storage/database.svelte'
import { invalidateChatMessageRender, invalidateDisplay } from '../stores.svelte'
import { alertSelect, alertError, alertInput, alertNormal, alertConfirm, notifyError } from '../alert.svelte'
import { HypaProcesser } from './memory/hypamemory'
import { generateImageThroughWorkflow } from './revenant/workflow/imageWorkflow'
import { parseImageGenerationOptions } from '../imageGeneration/options'
import { getInlayAsset } from './files/inlays'
import { assetToInlay } from './files/assetInlay'
import type { OpenAIChat, MultiModal } from './index.svelte'
import { requestChatData, type StreamResponseChunk } from './request/request'
import { createEntityId } from 'src/ts/id'
import { getModuleLorebooks, getModuleTriggers } from './modules'
import { tokenize } from '../tokenizer'
import { fetchNative } from '../globalApi.svelte'
import {
    consumeRecoverableAuxiliaryGeneration,
    findRecoverableAuxiliaryGeneration,
    listRecoverableAuxiliaryGenerations,
    resolveRecoverableAuxiliaryGenerations,
} from './revenant/auxiliary'
import { loadLoreBookV3Prompt } from './lorebook.svelte'
import { getPersonaPrompt, getUserName, getUserIcon } from '../util'
import { commitTriggerChat } from './triggerOrigin'
import {
    createRevenantOperation,
    isRevenantJobActive,
    isRevenantLuaLlmOperation,
    type RecoverableAuxiliaryJob,
    type RevenantLuaLlmOperation,
} from './revenant'
import { wrapRevenantLua } from './revenant/postprocess'
import { mountLuaModule, patchLuaMarshaling, prepareLuaEngine, runLuaSource } from './luaBytecode'
import { queueDisplayLua } from './luaDisplayQueue'
import {
    invokeLuaMode,
    registerLuaCoreApis,
    registerLuaEffectApis,
    type LuaCoreAdapter,
    type LuaEffectAdapter,
    type LuaEffectApiName,
    luaLoreBooksResult,
    luaMayListenForEditMode,
} from './luaCore'
import {
    extractLuaLlmInlays,
    luaLlmResult,
    luaLlmRequestIdentity,
    normalizeLuaLlmPrompt,
    parseLuaLlmOptions,
    resolveLuaAxLlmMode,
    type LuaAxLlmMode,
} from './luaLlmCore'

let luaFactoryPromise: Promise<LuaFactory> | undefined
let lastRequestResetTime = 0
let lastRequestsCount = 0

interface LuaInvocation {
    chat: Chat
    character: character | simpleCharacterArgument
    moduleId?: string
    execution?: LuaExecution
    completedJobIds: Set<string>
    nextCallIndex: number
    core: LuaCoreAdapter
    lowLevelAccess: boolean
}

interface ScriptEngine {
    engine: LuaEngine
    current?: LuaInvocation
}

type LuaExecution = Omit<RevenantLuaLlmOperation, 'operationId' | 'replayKey' | 'callIndex'>

// Keep recovery in the originating tab across reloads. Storage may be disabled.
const luaSessionId = (() => {
    const key = 'revenant.luaSessionId'
    const id = createEntityId()
    try {
        const existing = sessionStorage.getItem(key)
        if (existing) return existing
        sessionStorage.setItem(key, id)
    } catch {
        // Only this page can resume its detached calls.
    }
    return id
})()

// The model can finish while Lua is still generating an image or saving the chat.
const runningLuaExecutions = new Set<LuaExecution>()

function ownsLuaJob(context: RevenantLuaLlmOperation) {
    return context.sessionId === undefined || context.sessionId === luaSessionId
}

async function getLuaReplayJob(replayKey: string): Promise<RecoverableAuxiliaryJob | undefined> {
    return await findRecoverableAuxiliaryGeneration(
        job =>
            isRevenantLuaLlmOperation(job.operationContext) &&
            ownsLuaJob(job.operationContext) &&
            job.operationContext.replayKey === replayKey,
    )
}

interface ScriptArgs {
    char?: character | simpleCharacterArgument
    chat?: Chat
    data?: string | OpenAIChat[]
    setVar?: (key: string, value: string) => void
    getVar?: (key: string) => string
    lowLevelAccess?: boolean
    meta?: object
    mode?: string
    moduleId?: string
    revenantReplayJobIds?: string[]
}

export function runScripted(code: string, arg: ScriptArgs) {
    const char = arg.char ?? getCurrentCharacter()
    const chat = arg.chat ?? getCurrentChat()
    const mode = arg.mode ?? 'manual'
    return queueLua(mode, () => {
        const script = { code, moduleId: arg.moduleId, lowLevelAccess: arg.lowLevelAccess ?? false }
        // Recovery replays the script from its initial state.
        const slot = arg.revenantReplayJobIds ? undefined : prepareSlots(mode, char.chaId, chat?.id, [script])[0]
        return executeScript(code, { ...arg, char, chat, mode }, slot)
    })
}

async function executeScript(
    code: string,
    arg: ScriptArgs & Required<Pick<ScriptArgs, 'char' | 'chat' | 'mode'>>,
    slot?: ScriptSlot,
) {
    const { char: requestedCharacter, chat, mode } = arg
    const char =
        requestedCharacter.type === 'simple' && requestedCharacter.chaId
            ? (getDatabase().characters.find(character => character.chaId === requestedCharacter.chaId) ??
              requestedCharacter)
            : requestedCharacter
    const data = arg.data ?? ''
    const setVar = arg.setVar ?? ((key, value) => setChatVarOf(chat, key, value))
    const getVar = arg.getVar ?? (key => getChatVarOf(chat, key, char.type === 'simple' ? '' : char.defaultVariables))
    const meta = arg.meta ?? {}

    let stopSending = false
    const lowLevelAccess = arg.lowLevelAccess ?? false
    let execution: LuaExecution | undefined
    const completedJobIds = new Set(arg.revenantReplayJobIds)
    if (char.type === 'character' && char.chaId && chat?.id && lowLevelAccess) {
        const lastMessage = chat.message?.at(-1)
        const anchorMessageId =
            lastMessage?.chatId ??
            (await sha256Hex(
                new TextEncoder().encode(
                    `${chat.message?.length ?? 0}:${lastMessage?.role ?? ''}:${lastMessage?.data ?? ''}`,
                ),
            ))
        const codeHash = await sha256Hex(new TextEncoder().encode(code))
        const interactionInput =
            (mode === 'onButtonClick' || mode === 'onFormSubmit') && typeof data === 'string'
                ? { data, meta }
                : undefined
        const inputHash = interactionInput
            ? await sha256Hex(new TextEncoder().encode(JSON.stringify([data, meta])))
            : undefined
        execution = {
            kind: 'lua-llm',
            sessionId: luaSessionId,
            executionKey: `${char.chaId}:${chat.id}:${mode}:${arg.moduleId ?? ''}:${anchorMessageId}:${codeHash}${inputHash ? `:${inputHash}` : ''}`,
            characterId: char.chaId,
            roomId: chat.id,
            mode,
            code,
            lowLevelAccess,
            ...interactionInput,
            moduleId: arg.moduleId,
            anchorMessageId,
        }
    }

    const cached = slot?.cached
    if (slot) slot.cached = undefined
    let accessKey: string | undefined
    const state = cached ?? (await createScriptEngine())
    state.current = {
        character: char,
        chat,
        moduleId: arg.moduleId,
        lowLevelAccess,
        execution,
        completedJobIds,
        nextCallIndex: 0,
        core: {
            canSetVariable: key => key === accessKey,
            canMutate: key => mode !== 'editDisplay' && key === accessKey,
            getChat: () => chat,
            getCharacter: () => {
                const db = getDatabase()
                return db.characters.find(character => character.chaId === char.chaId) ?? (char as character)
            },
            getVar,
            setVar,
            getGlobalVar: getGlobalChatVar,
            stop: () => {
                stopSending = true
            },
            render: value => risuChatParser(value, { chara: char.type === 'character' ? char : undefined }),
        },
    }
    let scriptCompleted = false
    try {
        if (!cached) await initializeScript(state, code)
        accessKey = createEntityId()
        let res: unknown
        try {
            res = (await invokeLuaMode(state.engine.global, mode, accessKey, data, meta)).result
            if (res === false) stopSending = true
            scriptCompleted = true
        } catch (error) {
            console.error(error)
        } finally {
            accessKey = undefined
        }
        let chatSaved = false
        if (scriptCompleted && execution && completedJobIds.size > 0 && char.type === 'character' && chat?.id) {
            // Save side effects before acknowledging the provider results so recovery can replay safely.
            chatSaved = await commitTriggerChat({ characterId: char.chaId, chatId: chat.id }, chat)
            if (!chatSaved) {
                throw new Error(`Revenant Lua target chat not found: ${chat.id}`)
            }
            for (const jobId of completedJobIds) {
                await consumeRecoverableAuxiliaryGeneration(jobId)
            }
        }

        if (slot && scriptCompleted) slot.cached = state
        return {
            stopSending,
            chat,
            res,
            chatSaved,
        }
    } finally {
        if (execution) runningLuaExecutions.delete(execution)
        state.current = undefined
        if (!slot?.cached) state.engine.global.close()
    }
}

async function initializeScript(state: ScriptEngine, code: string) {
    const apis = new Map<string, LuaApiHandler>()
    const declareAPI = (name: string, func: LuaApiHandler) => {
        apis.set(name, func)
    }
    registerLuaCoreApis(declareAPI, () => state.current!.core)
    const requestContext = () => {
        const { character, chat, moduleId } = state.current!
        return { currentChar: character.type === 'character' ? character : undefined, currentChat: chat, moduleId }
    }
    const effectHandlers: Partial<Record<LuaEffectApiName, LuaApiHandler>> = {}
    const addEffect = (name: LuaEffectApiName, handler: LuaApiHandler) => {
        effectHandlers[name] = handler
    }
    const effects: LuaEffectAdapter = {
        canUseSafeApi: key => state.current!.core.canMutate(key),
        canUseLowLevelApi: key => state.current!.lowLevelAccess && state.current!.core.canMutate(key),
        invoke: (name, args) => effectHandlers[name]?.(...args),
    }
    registerLuaEffectApis(declareAPI, () => effects)
    addEffect('alertError', (id: string, value: string) => {
        alertError(value)
    })
    addEffect('alertNormal', (id: string, value: string) => {
        alertNormal(value)
    })
    addEffect('alertInput', (id: string, value: string, defaultValue?: unknown) => {
        return alertInput(value, undefined, typeof defaultValue === 'string' ? defaultValue : undefined)
    })
    addEffect('alertSelect', (id: string, value: string[]) => {
        return alertSelect(value)
    })
    addEffect('alertConfirm', (id: string, value: string) => {
        return alertConfirm(value).then(res => (res ? true : false))
    })

    addEffect('getTokens', async (id: string, value: string) => {
        return await tokenize(value)
    })

    addEffect('sleep', (id: string, time: number) => {
        return new Promise(resolve => {
            setTimeout(() => {
                resolve(true)
            }, time)
        })
    })

    addEffect('logMain', (value: string) => {
        if (isDebugEnabled()) {
            console.debug(JSON.parse(value))
        }
    })

    addEffect('reloadDisplay', (_id: string) => {
        invalidateDisplay()
    })

    addEffect('reloadChat', (id: string, index: number) => {
        invalidateChatMessageRender(index)
    })

    addEffect('similarity', async (id: string, source: string, value: string[]) => {
        const processer = new HypaProcesser()
        await processer.addText(value)
        return await processer.similaritySearch(source)
    })

    addEffect('request', async (id: string, url: string) => {
        if (lastRequestResetTime + 60000 < Date.now()) {
            lastRequestsCount = 0
            lastRequestResetTime = Date.now()
        }

        if (lastRequestsCount > 5) {
            return JSON.stringify({
                status: 429,
                data: 'Too many requests. you can request 5 times per minute',
            })
        }

        lastRequestsCount++

        try {
            if (url.length > 120) {
                return JSON.stringify({
                    status: 413,
                    data: 'URL to large. max is 120 characters',
                })
            }

            if (!url.startsWith('https://')) {
                return JSON.stringify({
                    status: 400,
                    data: 'Only https requests are allowed',
                })
            }

            const bannedURL = ['https://realm.risuai.net', 'https://risuai.net', 'https://risuai.xyz']

            for (const burl of bannedURL) {
                if (url.startsWith(burl)) {
                    return JSON.stringify({
                        status: 400,
                        data: 'request to ' + url + ' is not allowed',
                    })
                }
            }

            const d = await fetchNative(url, {
                method: 'GET',
            })
            const text = await d.text()
            return JSON.stringify({
                status: d.status,
                data: text,
            })
        } catch {
            return JSON.stringify({
                status: 400,
                data: 'internal error',
            })
        }
    })

    addEffect('generateImage', async (id: string, value: string, negValue: string = '', rawOptions?: unknown) => {
        let options
        try {
            options = parseImageGenerationOptions(rawOptions)
        } catch (error) {
            return 'Error: ' + (error instanceof Error ? error.message : String(error))
        }
        const imageCharacter =
            state.current!.character?.type === 'character' ? state.current!.character : getCurrentCharacter()
        try {
            return await generateImageThroughWorkflow({
                characterId: imageCharacter.chaId,
                roomId: state.current!.chat.id,
                prompt: value,
                negativePrompt: negValue,
                ...options,
            })
        } catch (error) {
            notifyError(error)
            return 'Error: Image generation failed'
        }
    })

    // The asset ID doubles as the inlay ID, so repeated calls reuse one inlay.
    const assetImageInlay = (asset: string | undefined) => assetToInlay(asset, asset)
    addEffect('getCharacterImageMain', async () => {
        const character = state.current!.character
        return assetImageInlay(character?.type === 'character' ? character.image : undefined)
    })
    addEffect('getPersonaImageMain', async () => assetImageInlay(getUserIcon()))

    addEffect('hash', async (id: string, value: string) => {
        return await sha256Hex(new TextEncoder().encode(value))
    })

    const collectLuaStreamText = async (stream: ReadableStream<StreamResponseChunk>) => {
        const reader = stream.getReader()
        let text = ''
        try {
            while (true) {
                const { done, value } = await reader.read()
                if (done) break
                if (value && typeof value['0'] === 'string') {
                    text = value['0']
                }
            }
        } finally {
            reader.releaseLock()
        }
        return text
    }

    const prepareRevenantLuaCall = async (
        modelMode: 'model' | LuaAxLlmMode,
        requestIdentity: string,
    ): Promise<{
        replay?: string
        operationContext?: RevenantLuaLlmOperation
    }> => {
        const current = state.current!
        const { execution, completedJobIds } = current
        if (!execution) return {}
        runningLuaExecutions.add(execution)
        const callIndex = current.nextCallIndex++
        const requestHash = await sha256Hex(new TextEncoder().encode(`${modelMode}\n${requestIdentity}`))
        const replayKey = `${execution.executionKey}:${callIndex}:${requestHash}`
        const existing = await getLuaReplayJob(replayKey)
        const projectedContent = existing?.projection?.content ?? ''
        if (existing?.status === 'generated' && projectedContent.length > 0) {
            completedJobIds.add(existing.jobId)
            return { replay: projectedContent }
        }
        if (existing) {
            // Failed or interrupted work has no reliable return value; consume it before retrying.
            await consumeRecoverableAuxiliaryGeneration(existing.jobId)
        }
        return {
            operationContext: createRevenantOperation({ ...execution, replayKey, callIndex }),
        }
    }

    const completeRevenantLuaCall = async (operationContext: RevenantLuaLlmOperation | undefined): Promise<boolean> => {
        if (!operationContext) return true
        const jobs = await listRecoverableAuxiliaryGenerations(true)
        const job = jobs.find(
            candidate =>
                isRevenantLuaLlmOperation(candidate.operationContext) &&
                candidate.operationContext.operationId === operationContext.operationId,
        )
        if (!job) return false
        if (isRevenantJobActive(job.status)) return false
        state.current!.completedJobIds.add(job.jobId)
        return true
    }

    const runLuaLlm = async (
        modelMode: 'model' | LuaAxLlmMode,
        promptStr: string,
        useMultimodal = false,
        optionsStr?: string,
        options = parseLuaLlmOptions(optionsStr),
    ): Promise<string> => {
        const promptbody: OpenAIChat[] = normalizeLuaLlmPrompt(promptStr)
        // Built before multimodal handling rewrites the message content.
        const requestIdentity = luaLlmRequestIdentity(promptbody, useMultimodal, options)
        if (useMultimodal) {
            for (const message of promptbody) {
                const normalized = extractLuaLlmInlays({
                    role: message.role === 'system' || message.role === 'user' ? message.role : 'assistant',
                    content: String(message.content ?? ''),
                })
                message.content = normalized.content
                const multimodals: MultiModal[] = await Promise.all(
                    normalized.inlayIds.map(async inlayId => {
                        const inlayData = await getInlayAsset(inlayId)
                        return {
                            type: inlayData?.type,
                            base64: inlayData?.data,
                            width: inlayData?.width,
                            height: inlayData?.height,
                        }
                    }),
                )
                message.multimodals = multimodals.length > 0 ? multimodals : undefined
            }
        }

        const revenantCall = await prepareRevenantLuaCall(modelMode, requestIdentity)
        if (revenantCall.replay !== undefined) {
            return JSON.stringify(luaLlmResult(true, revenantCall.replay))
        }
        const result = await requestChatData(
            {
                formated: promptbody,
                bias: {},
                ...requestContext(),
                useStreaming: options.streaming === true,
                forceStreaming: options.streaming === true,
                noMultiGen: true,
                revenantOperationContext: revenantCall.operationContext,
            },
            modelMode,
        )

        if (result.type === 'fail') {
            const failure = luaLlmResult(false, result.result, true)
            const completed = await completeRevenantLuaCall(revenantCall.operationContext)
            if (!completed && revenantCall.operationContext) {
                throw new Error('Revenant Lua generation detached; awaiting automatic recovery')
            }
            return JSON.stringify(failure)
        }
        if (result.type === 'streaming') {
            try {
                const text = await collectLuaStreamText(result.result)
                await completeRevenantLuaCall(revenantCall.operationContext)
                return JSON.stringify(luaLlmResult(true, text))
            } catch (error) {
                if (revenantCall.operationContext) throw error
                return JSON.stringify(luaLlmResult(false, error, true))
            }
        }
        if (result.type === 'multiline') {
            return JSON.stringify(luaLlmResult(false, result.result))
        }
        await completeRevenantLuaCall(revenantCall.operationContext)
        return JSON.stringify(luaLlmResult(true, result.result))
    }

    addEffect(
        'LLMMain',
        async (_id: string, promptStr: string, useMultimodal: boolean = false, optionsStr?: string) =>
            await runLuaLlm('model', promptStr, useMultimodal, optionsStr),
    )

    addEffect('simpleLLM', async (_id: string, prompt: string) => {
        const revenantCall = await prepareRevenantLuaCall('model', prompt)
        if (revenantCall.replay !== undefined) {
            return luaLlmResult(true, revenantCall.replay)
        }
        const result = await requestChatData(
            {
                formated: [
                    {
                        role: 'user',
                        content: prompt,
                    },
                ],
                bias: {},
                ...requestContext(),
                useStreaming: false,
                noMultiGen: true,
                revenantOperationContext: revenantCall.operationContext,
            },
            'model',
        )

        if (result.type === 'fail') {
            const failure = luaLlmResult(false, result.result, true)
            const completed = await completeRevenantLuaCall(revenantCall.operationContext)
            if (!completed && revenantCall.operationContext) {
                throw new Error('Revenant Lua generation detached; awaiting automatic recovery')
            }
            return failure
        }

        if (result.type === 'streaming' || result.type === 'multiline') {
            return luaLlmResult(false, result.result)
        }

        await completeRevenantLuaCall(revenantCall.operationContext)
        return luaLlmResult(true, result.result)
    })

    addEffect('getPersonaName', () => getUserName())
    addEffect('getPersonaDescription', () => state.current!.core.render(getPersonaPrompt()))
    addEffect('getLoreBooksMain', (_id, search: string, asTable) => {
        const { character, chat, core } = state.current!
        if (character.type !== 'character') return
        return luaLoreBooksResult(
            [chat?.localLore ?? [], character.globalLore ?? [], getModuleLorebooks(character, chat)],
            search,
            core.render,
            asTable,
        )
    })

    type upsertLoreBookOptions = {
        alwaysActive?: boolean
        insertOrder?: number
        key?: string
        secondKey?: string
        regex?: boolean
    }

    addEffect('upsertLocalLoreBook', (id: string, name: string, content: string, options: upsertLoreBookOptions) => {
        const activeCharacter = state.current!.character
        if (activeCharacter?.type !== 'character') {
            return
        }

        const { alwaysActive = false, insertOrder = 100, key = '', regex = false, secondKey = '' } = options

        const chat = state.current!.chat
        const newLocalLoreBooks = (chat.localLore ?? []).filter(book => book.comment !== name)
        newLocalLoreBooks.push({
            alwaysActive,
            comment: name,
            content: content,
            insertorder: insertOrder,
            mode: 'normal',
            key,
            secondkey: secondKey,
            selective: !!secondKey,
            useRegex: regex,
        })
        chat.localLore = newLocalLoreBooks
    })

    addEffect('loadLoreBooksMain', async (id: string, reserve: number) => {
        const db = getDatabase()

        const selectedChar = state.current!.character

        if (selectedChar.type !== 'character') {
            return
        }

        const fullLoreBooks = (await loadLoreBookV3Prompt({ character: selectedChar, chat: state.current!.chat }))
            .actives
        const maxContext = db.maxContext - reserve
        if (maxContext < 0) {
            return JSON.stringify([])
        }

        let totalTokens = 0
        const loreBooks = []

        for (const book of fullLoreBooks) {
            const parsed = risuChatParser(book.prompt, { chara: selectedChar }).trim()
            if (parsed.length === 0) {
                continue
            }

            const tokens = await tokenize(parsed)

            if (totalTokens + tokens > maxContext) {
                break
            }
            totalTokens += tokens
            loreBooks.push({
                data: parsed,
                role: book.role === 'assistant' ? 'char' : book.role,
            })
        }

        return JSON.stringify(loreBooks)
    })

    addEffect(
        'axLLMMain',
        async (_id: string, promptStr: string, useMultimodal: boolean = false, optionsStr?: string) => {
            const options = parseLuaLlmOptions(optionsStr)
            let mode: LuaAxLlmMode
            try {
                mode = resolveLuaAxLlmMode(options)
            } catch (error) {
                return JSON.stringify(luaLlmResult(false, error instanceof Error ? error.message : error, true))
            }
            return runLuaLlm(mode, promptStr, useMultimodal, optionsStr, options)
        },
    )

    await prepareLuaEngine(state.engine, apis)
    await runLuaSource(state.engine, wrapRevenantLua(code))
}

const recoveringRevenantLuaChats = new Map<string, Promise<number>>()
const revenantLuaRecoveryCheckedAt = new Map<string, number>()

export async function recoverRevenantLuaJobsForChat(
    char: character,
    chat: Chat,
    onJobUpdate?: (job: RecoverableAuxiliaryJob) => void,
): Promise<number> {
    if (!char?.chaId || !chat?.id || chat._placeholder) return 0
    const recoveryKey = `${char.chaId}/${chat.id}`
    const existing = recoveringRevenantLuaChats.get(recoveryKey)
    if (existing) return existing
    if (Date.now() - (revenantLuaRecoveryCheckedAt.get(recoveryKey) ?? 0) < 1000) return 0
    revenantLuaRecoveryCheckedAt.set(recoveryKey, Date.now())

    const recovery = (async () => {
        const jobs = await resolveRecoverableAuxiliaryGenerations({
            jobType: 'otherAx',
            onJobUpdate,
            isContext: isRevenantLuaLlmOperation,
            matchesContext: context =>
                context.characterId === char.chaId &&
                context.roomId === chat.id &&
                ownsLuaJob(context) &&
                !Array.from(runningLuaExecutions).some(run => run.executionKey === context.executionKey),
        })
        const grouped = new Map<
            string,
            {
                context: RevenantLuaLlmOperation
                jobIds: string[]
            }
        >()
        for (const job of jobs) {
            const context = job.operationContext
            const group = grouped.get(context.executionKey) ?? { context, jobIds: [] }
            group.jobIds.push(job.jobId)
            grouped.set(context.executionKey, group)
        }

        let recovered = 0
        const availableLuaCodes = new Set(
            char.triggerscript
                .concat(getModuleTriggers(char, chat))
                .flatMap(trigger => trigger.effect)
                .flatMap(effect => (effect.type === 'triggerlua' ? [effect.code] : [])),
        )
        for (const { context, jobIds } of grouped.values()) {
            if (!availableLuaCodes.has(context.code)) {
                // Persisted job code must still be installed on the current character/module.
                for (const jobId of jobIds) {
                    await consumeRecoverableAuxiliaryGeneration(jobId)
                }
                continue
            }
            const anchorExists = chat.message.some(message => message?.chatId === context.anchorMessageId)
            if (!anchorExists && chat.message.at(-1)?.chatId) {
                // Removed or replaced triggering messages invalidate old script results.
                continue
            }
            await runScripted(context.code, {
                char,
                chat,
                lowLevelAccess: context.lowLevelAccess,
                data: context.data,
                meta: context.meta,
                moduleId: context.moduleId,
                mode: context.mode,
                revenantReplayJobIds: jobIds,
            })
            recovered += 1
        }
        return recovered
    })().finally(() => {
        recoveringRevenantLuaChats.delete(recoveryKey)
    })
    recoveringRevenantLuaChats.set(recoveryKey, recovery)
    return recovery
}

async function makeLuaFactory() {
    const factory = new LuaFactory(import.meta.env.SSR ? undefined : luaWasmUrl)
    await patchLuaMarshaling(factory)
    for (let attempt = 0; attempt < 3; attempt++) {
        const source = await fetch('/lua/json.lua')
            .then(response => (response.ok ? response.text() : ''))
            .catch(() => '')
        if (source) {
            await mountLuaModule(factory, 'json.lua', source)
            return factory
        }
    }
    throw new Error('Failed to load /lua/json.lua')
}

function getLuaFactory() {
    return (luaFactoryPromise ??= makeLuaFactory().catch(error => {
        luaFactoryPromise = undefined
        throw error
    }))
}

async function createScriptEngine(): Promise<ScriptEngine> {
    const factory = await getLuaFactory()
    return { engine: await factory.createEngine({ injectObjects: true, enableProxy: false }) }
}

export function preloadLuaRuntime(): void {
    getLuaFactory().catch(() => {})
}

export function hasLuaTrigger(char: character, chat?: Chat): boolean {
    return (char.triggerscript ?? [])
        .concat(getModuleTriggers(char, chat))
        .some(trigger => trigger?.effect?.some(effect => effect?.type === 'triggerlua'))
}

interface ScriptSlot {
    code: string
    moduleId?: string
    lowLevelAccess?: boolean
    cached?: ScriptEngine
}

const MAX_MODES = 16
const MAX_SLOTS = 16
const queues = new Map<string, Promise<unknown>>()
const engines = new Map<string, { characterId: string; chatId: string; slots: ScriptSlot[] }>()

function queueLua<T>(mode: string, task: () => Promise<T>): Promise<T> {
    const run =
        mode === 'editDisplay' ? queueDisplayLua(task) : (queues.get(mode) ?? Promise.resolve()).then(task, task)
    queues.set(mode, run)
    return run.finally(() => {
        if (queues.get(mode) === run) queues.delete(mode)
        // Manual triggers can have arbitrary names. Evict only idle modes.
        for (const [key, entry] of engines) {
            if (engines.size <= MAX_MODES) break
            if (queues.has(key)) continue
            engines.delete(key)
            for (const slot of entry.slots) slot.cached?.engine.global.close()
        }
    })
}

function prepareSlots(
    mode: string,
    characterId: string | undefined,
    chatId: string | undefined,
    scripts: ScriptSlot[],
) {
    const previous = engines.get(mode)
    const sameRoom = previous?.characterId === characterId && previous?.chatId === chatId
    const slots = characterId && chatId ? scripts.slice(0, MAX_SLOTS) : []
    for (const [i, slot] of (previous?.slots ?? []).entries()) {
        const next = slots[i]
        if (
            sameRoom &&
            next &&
            slot.code === next.code &&
            slot.moduleId === next.moduleId &&
            slot.lowLevelAccess === next.lowLevelAccess
        ) {
            slots[i] = slot
        } else {
            slot.cached?.engine.global.close()
        }
    }
    engines.delete(mode)
    if (characterId && chatId && slots.length) engines.set(mode, { characterId, chatId, slots })
    return slots
}

function* luaEditListeners(char: character | simpleCharacterArgument, mode: string) {
    const triggers = char.triggerscript ?? []
    const modules = getModuleTriggers()
    for (const trigger of modules.length ? triggers.concat(modules) : triggers) {
        const effect = trigger?.effect?.[0]
        if (effect?.type === 'triggerlua' && luaMayListenForEditMode(effect.code, mode)) {
            yield { code: effect.code, moduleId: trigger.moduleId }
        }
    }
}

export async function runLuaEditTrigger<T extends string | OpenAIChat[]>(
    char: character | simpleCharacterArgument,
    mode: string,
    content: T,
    meta?: object,
): Promise<T> {
    if (mode === 'editprocess') return content
    if (mode === 'editinput') mode = 'editInput'
    if (mode === 'editoutput') mode = 'editOutput'
    if (mode === 'editdisplay') mode = 'editDisplay'

    try {
        const isDisplay = mode === 'editDisplay'
        const listeners = [...luaEditListeners(char, mode)]
        if (!listeners.length && !engines.has(mode) && !queues.has(mode)) return content
        const chat = getCurrentChat()
        const run = async () => {
            if (isDisplay && getCurrentChat() !== chat) return content
            const slots = prepareSlots(mode, char.chaId, chat?.id, listeners)
            let data = content
            for (const [i, { code, moduleId }] of listeners.entries()) {
                const { res } = await executeScript(code, { char, chat, mode, data, meta, moduleId }, slots[i])
                data = (res as T | undefined) ?? data
            }
            return data
        }
        return await queueLua(mode, run)
    } catch {
        return content
    }
}

export function hasLuaEditRequestListener(char: character | simpleCharacterArgument): boolean {
    return !luaEditListeners(char, 'editRequest').next().done
}

export async function runLuaInteractionTrigger(
    type: 'button' | 'form',
    char: character | simpleCharacterArgument,
    data: string,
    chat: Chat,
    meta: object = {},
) {
    let runResult
    const mode = type === 'button' ? 'onButtonClick' : 'onFormSubmit'
    const triggers = char.triggerscript
        .map<triggerscript>(v => ({
            ...v,
            lowLevelAccess: char.type !== 'simple' ? (char.lowLevelAccess ?? false) : false,
        }))
        .concat(getModuleTriggers(char.type === 'character' ? char : undefined, chat))

    for (const trigger of triggers) {
        const effect = trigger?.effect?.[0]
        if (effect?.type !== 'triggerlua') continue
        runResult = await runScripted(effect.code, {
            char,
            chat,
            lowLevelAccess: trigger.lowLevelAccess,
            mode,
            data,
            meta,
            moduleId: trigger.moduleId,
        })
    }
    return runResult
}
