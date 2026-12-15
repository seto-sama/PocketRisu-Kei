import { getChatPage } from 'src/ts/storage/chatSelection.svelte'
import { parseChatML } from '../parser/chatML'
import { getDatabase, type character, type customscript } from '../storage/database.svelte'
import { defaultTranslatorPrompt, getCurrentTranslatorPresetFromState, type TranslatorPreset } from './presets'
import { globalFetch } from '../globalApi.svelte'
import { notifyError } from '../alert.svelte'
import { collectStreamingText } from '../process/request/shared'
import { requestChatData } from '../process/request/request'
import { type OpenAIChat } from '../process/index.svelte'
import { applyMarkdownToNode } from '../parser/markdownRender'
import type { simpleCharacterArgument } from '../parser/types'
import { selIdState } from '../stores.svelte'
import { getLLMCache, setLLMCache } from './translationCache'
import { getModuleRegexScripts } from '../process/modules'
import { getNodetextToSentence } from '../util'
import { processScriptFull } from '../process/scripts'
import { playNotificationSound } from '../notificationSound'
import { language } from '../../lang'
import {
    completeRevenantTranslation,
    decodeRevenantTranslation,
    isUsableTranslationResult,
    prepareRevenantTranslationRequest,
    recoverRevenantTranslationJobs,
} from '../process/revenant/recovery/translationRecovery'
import type { RecoverableAuxiliaryJob, RevenantChatMessageTranslationTarget } from '../process/revenant'

const translationCache = new Map<string, string>()
const translationCacheKey = (from: string, to: string, text: string) =>
    `${getDatabase().translatorType}\u0000${from}\u0000${to}\u0000${text}`

function rememberTranslation(from: string, to: string, source: string, result: string) {
    translationCache.set(translationCacheKey(from, to, source), result)
    translationCache.set(translationCacheKey(to, from, result), source)
    while (translationCache.size > 2000) translationCache.delete(translationCache.keys().next().value!)
}

const translationDirection = (reverse: boolean, from: string, target: string) => ({
    from: reverse ? from : target,
    to: reverse ? target : from,
})

function configuredTranslationLanguages(db = getDatabase()) {
    return {
        to: db.translator,
        from: db.translatorInputLanguage,
    }
}

function applyTranslatorContextSlots(
    prompt: string,
    context: { from: string; to: string; translatorNote: string },
): string {
    return prompt
        .replaceAll('{{slot::from}}', context.from)
        .replaceAll('{{slot}}', context.to)
        .replaceAll('{{slot::tnote}}', context.translatorNote)
}

let bergamotTranslate: (text: string, from: string, to: string, html?: boolean) => Promise<string> | null = null

const revenantTranslationCache = {
    get: getLLMCache,
    store: setLLMCache,
}

export async function recoverAuxiliaryTranslationJobs(
    force = false,
    notifyScope?: { characterId: string; roomId: string },
    onJobUpdate?: (job: RecoverableAuxiliaryJob) => void,
): Promise<number> {
    return recoverRevenantTranslationJobs(revenantTranslationCache, {
        force,
        scope: notifyScope,
        onJobUpdate,
    })
}

export function getCurrentTranslatorPreset(): TranslatorPreset {
    return getCurrentTranslatorPresetFromState(getDatabase())
}

export interface PromptTranslatorOptions {
    preset: TranslatorPreset
    modelPresetId: string
    regenerate?: boolean
    cache?: boolean
    onRequestStatusActivate?: () => void
    onRequestStatusCancel?: () => void
}

export async function runPromptTranslator(
    text: string,
    options: PromptTranslatorOptions,
    signal?: AbortSignal,
): Promise<string> {
    signal?.throwIfAborted()
    const languages = configuredTranslationLanguages()
    if (!languages.to) return text
    return translateLLM(text, {
        to: languages.to,
        from: languages.from,
        signal,
        ...options,
        cacheKey: text,
    })
}

export async function translate(text: string, reverse: boolean, signal?: AbortSignal) {
    signal?.throwIfAborted()
    const db = getDatabase()
    if (!db.translator) return text
    const direction = translationDirection(reverse, db.translator, 'en')
    const cached = translationCache.get(translationCacheKey(direction.from, direction.to, text))
    if (cached !== undefined) return cached

    return runTranslator(text, reverse, db.translator, 'en', undefined, signal)
}

export async function runTranslator(
    text: string,
    reverse: boolean,
    from: string,
    target: string,
    exarg?: { translatorNote?: string },
    signal?: AbortSignal,
) {
    signal?.throwIfAborted()
    const arg = {
        ...translationDirection(reverse, from, target),
        host: 'translate.googleapis.com',

        translatorNote: exarg?.translatorNote,
    }
    const texts = text.split('\n')
    const chunks: [string, boolean][] = [['', true]]

    for (let i = 0; i < texts.length; i++) {
        if (
            texts[i].startsWith('{{img') ||
            texts[i].startsWith('{{raw') ||
            texts[i].startsWith('{{video') ||
            (texts[i].startsWith('{{audio') && texts[i].endsWith('}}')) ||
            texts[i].length === 0
        ) {
            chunks.push([texts[i], false])
            chunks.push(['', true])
        } else {
            const chunk = chunks[chunks.length - 1]
            chunk[0] = chunk[0] ? chunk[0] + '\n' + texts[i] : texts[i]
        }
    }

    const fullResult: string[] = []

    for (const chunk of chunks) {
        if (chunk[1]) {
            const trimed = chunk[0].trim()
            if (trimed.length === 0) {
                fullResult.push(chunk[0])
                continue
            }
            signal?.throwIfAborted()
            const result = await translateMain(trimed, arg, signal)
            signal?.throwIfAborted()

            if (result.startsWith('ERR::')) {
                notifyError(result)
                return text
            }

            fullResult.push(result.trim())
        } else {
            fullResult.push(chunk[0])
        }
    }

    const result = fullResult.join('\n').trim()
    rememberTranslation(arg.from, arg.to, text, result)

    return result
}

async function translateMain(
    text: string,
    arg: { from: string; to: string; host: string; translatorNote?: string },
    signal?: AbortSignal,
) {
    const db = getDatabase()
    if (db.translatorType === 'llm') {
        return translateLLM(text, { to: arg.to, from: arg.from, translatorNote: arg.translatorNote, signal })
    }
    if (db.translatorType == 'bergamot') {
        if (!bergamotTranslate) {
            const bergamotTranslator = await import('./bergamotTranslator')
            bergamotTranslate = bergamotTranslator.bergamotTranslate
        }

        const result = await bergamotTranslate(text, arg.from, arg.to, false)
        signal?.throwIfAborted()
        return result
    }
    if (db.useExperimentalGoogleTranslator) {
        const hqAvailable = true

        if (hqAvailable) {
            try {
                const ua = navigator.userAgent
                const d = await globalFetch(
                    `https://translate.google.com/m?tl=${arg.to}&sl=${arg.from}&q=${encodeURIComponent(text)}`,
                    {
                        headers: {
                            'User-Agent': ua,
                            Accept: '*/*',
                        },
                        method: 'GET',
                        abortSignal: signal,
                    },
                )
                const parser = new DOMParser()
                const dom = parser.parseFromString(String(d.data), 'text/html')
                const result = dom.querySelector('.result-container')?.textContent?.trim()
                if (result) {
                    return result
                }
            } catch {}
        }
    }

    const url =
        `https://${arg.host}/translate_a/single?client=gtx&dt=t&sl=${db.translatorInputLanguage}&tl=${arg.to}&q=` +
        encodeURIComponent(text)

    const f = await fetch(url, {
        method: 'GET',
        signal,
    })

    const res = await f.json()

    if (typeof res === 'string') {
        return res as unknown as string
    }

    if (!res[0] || res[0].length === 0) {
        return text
    }

    const result = (
        res[0]
            .map(s => s[0])
            .filter(Boolean)
            .join('') as string
    )
        .replace(/\* ([^*]+)\*/g, '*$1*')
        .replace(/\*([^*]+) \*/g, '*$1*')
    return result
}

export async function translateVox(text: string) {
    return jaTrans(text)
}

async function jaTrans(text: string) {
    return await runTranslator(text, true, 'en', 'ja')
}

function getChatMessageTranslationTarget(chatID: number): RevenantChatMessageTranslationTarget | null {
    if (chatID < 0) return null
    const db = getDatabase()
    const character = db.characters[selIdState.selId]
    const message = character?.chats?.[getChatPage(character)]?.message?.[chatID]
    if (!message) return null
    return {
        kind: 'chat-message',
        messageChatId: message.chatId ?? null,
        messageIndex: chatID,
        swipeId: message.swipeId ?? 0,
    }
}

export async function translateHTML(
    html: string,
    reverse: boolean,
    charArg: simpleCharacterArgument | string = '',
    chatID: number,
    regenerate = false,
    signal?: AbortSignal,
    onSnapshot?: (text: string) => void,
): Promise<string> {
    signal?.throwIfAborted()
    const db = getDatabase()
    if (!html || !db.translator) return html
    let alwaysExistChar: character | simpleCharacterArgument
    if (charArg !== '') {
        if (typeof charArg === 'string') {
            const db = getDatabase()
            const charId = selIdState.selId
            alwaysExistChar = db.characters[charId]
        } else {
            alwaysExistChar = charArg
        }
    } else {
        alwaysExistChar = {
            type: 'simple',
            customscript: [],
            chaId: 'simple',
        }
    }
    if (db.translatorType === 'llm') {
        const { to: tr, from } = configuredTranslationLanguages(db)
        let translated = false
        const r = await translateLLM(html, {
            to: tr,
            from,
            regenerate,
            signal,
            onSnapshot,
            target: getChatMessageTranslationTarget(chatID),
            onCacheState: cached => {
                translated = !cached
            },
        })
        signal?.throwIfAborted()
        if (translated) {
            playNotificationSound(db.translateSound, db.translateSoundVolume)
        }

        return applyEdittransRegex(r, charArg, alwaysExistChar)
    }
    if (db.translatorType == 'bergamot' && db.htmlTranslation) {
        const from = 'en'
        const to = db.translator

        if (!bergamotTranslate) {
            const bergamotTranslator = await import('./bergamotTranslator')
            bergamotTranslate = bergamotTranslator.bergamotTranslate
        }

        const result = await bergamotTranslate(html, from, to, true)
        signal?.throwIfAborted()
        return applyEdittransRegex(result, charArg, alwaysExistChar)
    }
    const dom = new DOMParser().parseFromString(html, 'text/html')

    let promises: Promise<void>[] = []
    async function translateNodeText(node: Node, reprocessDisplayScript: boolean = false) {
        if (node.textContent.trim().length !== 0) {
            const translateChunks = (node.textContent || '').split(/\n\n+/g)
            const translatedChunksPromises: Promise<string>[] = []
            for (const chunk of translateChunks) {
                const translatedPromise = translate(chunk, reverse, signal)
                translatedChunksPromises.push(translatedPromise)
            }

            const translatedChunks = await Promise.all(translatedChunksPromises)
            const translated = translatedChunks.join('\n\n')
            if (!reprocessDisplayScript) {
                node.textContent = translated
                return
            }

            const { data: processedTranslated } = await processScriptFull(
                alwaysExistChar,
                translated,
                'editdisplay',
                chatID,
            )
            if (translated == processedTranslated) {
                node.textContent = processedTranslated
                applyMarkdownToNode(node)
                return
            }

            const newNode = dom.createElement(node.nodeType === Node.TEXT_NODE ? 'span' : node.nodeName)
            newNode.innerHTML = processedTranslated
            node.parentNode.replaceChild(newNode, node)
            applyMarkdownToNode(newNode)
        }
    }

    async function translateNode(node: Node, parent?: Node): Promise<void> {
        if (node.nodeType === Node.TEXT_NODE) {
            if (node.textContent && parent) {
                const parentName = parent.nodeName.toLowerCase()
                if (parentName === 'script' || parentName === 'style') {
                    return
                }
                if (promises.length > 10) {
                    await Promise.all(promises)
                    promises = []
                }
                promises.push(translateNodeText(node))
            }
        } else if (node.nodeType === Node.ELEMENT_NODE) {
            if (node.nodeName.toLowerCase() === 'script' || node.nodeName.toLowerCase() === 'style') {
                return
            }
            if (db.combineTranslation && node.nodeName.toLowerCase() === 'p' && node instanceof HTMLElement) {
                const children = Array.from(node.childNodes)
                const blacklist = ['img', 'iframe', 'script', 'style', 'div', 'button', 'audio', 'video']
                const hasBlacklistChild = children.some(child => blacklist.includes(child.nodeName.toLowerCase()))
                if (
                    !hasBlacklistChild &&
                    node.getAttribute('translate') !== 'no' &&
                    !node.querySelector('[translate="no"]')
                ) {
                    const text = getNodetextToSentence(node)
                    const sentences = text.split('\n')
                    if (sentences.length > 1) {
                        node.innerHTML = ''
                        for (const sentence of sentences) {
                            const newNode = node.ownerDocument.createElement('span')
                            newNode.textContent = sentence
                            node.appendChild(newNode)
                            await translateNodeText(newNode, true)
                            node.appendChild(node.ownerDocument.createElement('br'))
                        }
                    } else {
                        node.textContent = sentences[0]
                        await translateNodeText(node, true)
                    }
                    return
                }
            }

            for (const child of Array.from(node.childNodes)) {
                if (node.nodeType === Node.ELEMENT_NODE && (node as Element)?.getAttribute('translate') === 'no') {
                    continue
                }
                await translateNode(child, node)
            }
        }
    }

    await translateNode(dom.body)

    await Promise.all(promises)
    const serializer = new XMLSerializer()
    let translatedHTML = serializer.serializeToString(dom)
    translatedHTML = translatedHTML.replace(/<\/?(html|body|head)[^>]*>/g, '')

    translatedHTML = applyEdittransRegex(translatedHTML, charArg, alwaysExistChar)

    return translatedHTML
}

interface TranslationOptions extends Partial<PromptTranslatorOptions> {
    to: string
    from: string
    translatorNote?: string
    signal?: AbortSignal
    target?: RevenantChatMessageTranslationTarget | null
    onCacheState?: (cached: boolean) => void
    cacheKey?: string
    onSnapshot?: (text: string) => void
}

async function translateLLM(text: string, arg: TranslationOptions): Promise<string> {
    // Capture the owner before cache awaits; the user may switch characters meanwhile.
    const currentChar = getDatabase().characters[selIdState.selId]
    const cacheKey = arg.cacheKey ?? text
    const shouldCache = arg.cache !== false
    arg.signal?.throwIfAborted()
    if (shouldCache && !arg.regenerate) {
        const cacheMatch = await getLLMCache(cacheKey)
        if (cacheMatch !== null) {
            arg.onCacheState?.(true)
            return cacheMatch
        }
    }
    // A miss may belong to a detached revenant job the throttled poll hasn't seen; recover once first.
    if (shouldCache) {
        await recoverRevenantTranslationJobs(revenantTranslationCache, {
            force: true,
            cacheKey,
            onSnapshot: arg.onSnapshot,
        })
    }
    arg.signal?.throwIfAborted()
    if (shouldCache && !arg.regenerate) {
        const recoveredCacheMatch = await getLLMCache(cacheKey)
        if (recoveredCacheMatch !== null) {
            arg.onCacheState?.(true)
            return recoveredCacheMatch
        }
    }
    const revenantRequest = prepareRevenantTranslationRequest(
        text,
        arg.regenerate === true,
        arg.target ?? null,
        cacheKey,
    )
    text = revenantRequest.requestText
    const revenantJob = { id: null as string | null }

    let translatorNote = ''
    if (arg.translatorNote) {
        translatorNote = arg.translatorNote
    } else if (currentChar?.type === 'character') {
        translatorNote = currentChar.translatorNote ?? ''
    } else {
        translatorNote = ''
    }
    let formated: OpenAIChat[] = []
    const preset = arg.preset ?? getCurrentTranslatorPreset()
    let prompt = preset.prompt || defaultTranslatorPrompt
    prompt = applyTranslatorContextSlots(prompt, {
        from: arg.from,
        to: arg.to,
        translatorNote,
    })
    const parsedPrompt = parseChatML(prompt.replaceAll('{{solt::content}}', text).replaceAll('{{slot::content}}', text))
    if (parsedPrompt) {
        formated = parsedPrompt
    } else {
        formated = [
            {
                role: 'system',
                content: prompt,
            },
            {
                role: 'user',
                content: text,
            },
        ]
    }
    const rq = await requestChatData(
        {
            formated,
            bias: {},
            currentChar,
            useStreaming: !!arg.onSnapshot,
            noMultiGen: true,
            modelPresetOverrideId: arg.modelPresetId,
            onRequestStatusActivate: arg.onRequestStatusActivate,
            onRequestStatusCancel: arg.onRequestStatusCancel,
            revenantOperationContext: shouldCache ? revenantRequest.operationContext : undefined,
            // Cached translations keep the final success until the cache write; ephemeral ones are acked automatically.
            revenantAuxiliaryResultPolicy: shouldCache ? 'retain-success' : undefined,
            onRevenantJobCreated: shouldCache
                ? jobId => {
                      revenantJob.id = jobId
                  }
                : undefined,
        },
        'translate',
        arg.signal,
    )

    if (rq.type === 'fail') {
        arg.signal?.throwIfAborted()
        notifyError(rq.result)
        return text
    }
    if (rq.type === 'multiline') {
        notifyError('Unexpected response type')
        return text
    }
    let output: string
    if (rq.type === 'streaming') {
        try {
            output = await collectStreamingText(
                rq.result,
                snapshot => {
                    if (snapshot.trim()) {
                        arg.onSnapshot?.(decodeRevenantTranslation(snapshot, revenantRequest.styleDecodes))
                    }
                },
                arg.signal,
            )
        } catch (error) {
            arg.signal?.throwIfAborted()
            notifyError(String(error))
            return text
        }
    } else {
        output = rq.result
    }
    arg.signal?.throwIfAborted()
    const result = shouldCache
        ? await completeRevenantTranslation(revenantTranslationCache, revenantRequest, output, revenantJob.id)
        : decodeRevenantTranslation(output, revenantRequest.styleDecodes)
    if (!isUsableTranslationResult(result)) {
        notifyError(language.errors.emptyTranslationResponse)
        return revenantRequest.cacheKey
    }
    arg.onCacheState?.(false)
    return result
}

function applyEdittransRegex(
    text: string,
    charArg: simpleCharacterArgument | string,
    alwaysExistChar: character | simpleCharacterArgument,
): string {
    if (charArg === '') return text

    const db = getDatabase()
    let scripts: customscript[] = []
    scripts = (db.presetRegex ?? []).concat(getModuleRegexScripts() ?? []).concat(alwaysExistChar?.customscript ?? [])

    for (const script of scripts) {
        if (script.type === 'edittrans') {
            const reg = new RegExp(script.in, script.ableFlag ? script.flag : 'g')
            const outScript = script.out.replaceAll('$n', '\n')
            text = text.replace(reg, outScript)
        }
    }
    return text
}
