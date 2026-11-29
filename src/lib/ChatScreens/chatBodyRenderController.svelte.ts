import { createSubscriber } from 'svelte/reactivity'
import { DBState } from '../../ts/stores.svelte'
import { ParseMarkdown, postTranslationParse } from '../../ts/parser/parser'
import type { CbsConditions } from '../../ts/parser/cbsCore'
import type { MarkdownRenderMode, simpleCharacterArgument } from '../../ts/parser/types'
import {
    getLLMCache,
    subscribeLLMTranslationCache,
    translateHTML,
} from '../../ts/translator/translator'
import {
    hasTranslationPlaceholders,
    maskUntranslatable,
} from '../../ts/translator/translationMask'

type ParseMessageMarkdown = (data: string, mode: MarkdownRenderMode) => Promise<string>

interface SharedTranslationTask {
    cacheKey: string | null
    promise: Promise<string>
    abortController: AbortController
}

const sharedTranslationTasks = new Map<string, SharedTranslationTask>()
const sharedTranslationTaskListeners = new Set<() => void>()
const suspendedTranslationTaskKeys = new Set<string>()
const translationResumeListeners = new Set<(taskKeys: ReadonlySet<string>) => void>()

function notifyTranslationResume() {
    if (document.visibilityState === 'hidden') return
    if (suspendedTranslationTaskKeys.size === 0) return
    const taskKeys = new Set(suspendedTranslationTaskKeys)
    suspendedTranslationTaskKeys.clear()
    translationResumeListeners.forEach(listener => listener(taskKeys))
}

export function subscribeTranslationResume(listener: (taskKeys: ReadonlySet<string>) => void) {
    translationResumeListeners.add(listener)
    if (translationResumeListeners.size === 1) {
        document.addEventListener('visibilitychange', notifyTranslationResume)
        window.addEventListener('pageshow', notifyTranslationResume)
        if (document.visibilityState !== 'hidden') queueMicrotask(notifyTranslationResume)
    }
    return () => {
        translationResumeListeners.delete(listener)
        if (translationResumeListeners.size === 0) {
            document.removeEventListener('visibilitychange', notifyTranslationResume)
            window.removeEventListener('pageshow', notifyTranslationResume)
        }
    }
}

function notifySharedTranslationTasks() {
    sharedTranslationTaskListeners.forEach(listener => listener())
}

export function subscribeSharedTranslationTaskChanges(listener: () => void) {
    sharedTranslationTaskListeners.add(listener)
    return () => sharedTranslationTaskListeners.delete(listener)
}

export function hasSharedTranslationTask(translationTaskKey: string): boolean {
    return Boolean(translationTaskKey && sharedTranslationTasks.has(translationTaskKey))
}

export const translationLoadingHTML = `<div style="display:flex;justify-content:center;align-items:center;height:48px;"><div style="animation: spin 1s linear infinite; border-radius: 50%; height: 32px; width: 32px; border: 2px solid var(--risu-theme-primary); border-top-color: transparent;"></div></div><style>@keyframes spin { to { transform: rotate(360deg); } }</style>`

export function createChatBodyRenderController(
    onTranslationTaskChange: (delta: 1 | -1) => void,
    onTranslationCancelAvailabilityChange: (cancel: (() => void) | null) => void = () => {},
) {
    let activeTranslationTasks = $state(0)
    let cacheRefresh = 0
    let lastCacheRefresh = 0
    let currentCacheKey: string | null = null
    let lastStreamingDisplay: boolean | null = null
    let lastTranslationPending: boolean | null = null
    let disposed = false
    const renderAbortController = new AbortController()
    const translationAbortControllers = new Map<AbortController, {
        persistOnDispose: boolean
    }>()
    const trackSharedTranslationTasks = createSubscriber((update) =>
        subscribeSharedTranslationTaskChanges(update)
    )

    function cancelTranslations(includePersistent = true) {
        for (const [controller, task] of translationAbortControllers) {
            if (!includePersistent && task.persistOnDispose) continue
            controller.abort()
        }
    }

    function updateTranslationCanceller() {
        onTranslationCancelAvailabilityChange(
            translationAbortControllers.size > 0
                ? cancelTranslations
                : null,
        )
    }

    const trackLLMTranslationCache = createSubscriber((update) =>
        subscribeLLMTranslationCache((key) => {
            if (
                activeTranslationTasks === 0
                && (key === null || key === currentCacheKey)
            ) {
                cacheRefresh += 1
                update()
            }
        })
    )

    function getCacheRevision() {
        trackLLMTranslationCache()
        return cacheRefresh
    }

    function beginRender(options: {
        streaming: boolean
        translationPending: boolean
    }) {
        const revision = getCacheRevision()
        const invalidated = revision !== lastCacheRefresh
            || lastStreamingDisplay !== options.streaming
            || lastTranslationPending !== options.translationPending
        lastCacheRefresh = revision
        lastStreamingDisplay = options.streaming
        lastTranslationPending = options.translationPending

        // A render already in flight must keep the mode it started with.
        const inlineThoughts = options.streaming
        return {
            invalidated,
            parseMarkdown(
                data: string,
                charArg: string | simpleCharacterArgument | null,
                mode: MarkdownRenderMode,
                chatId: number,
                cbsConditions: CbsConditions,
            ) {
                return ParseMarkdown(
                    data,
                    charArg,
                    mode,
                    chatId,
                    cbsConditions,
                    { inlineThoughts },
                )
            },
        }
    }

    async function runTranslationTask(
        task: (signal: AbortSignal) => Promise<string>,
        cacheKey: string | null,
        regenerate: boolean,
        translationTaskKey: string,
    ): Promise<string> {
        // Translation rendering is derived asynchronously. Always cross an
        // await boundary before mutating task state.
        await Promise.resolve()
        currentCacheKey = cacheKey
        const sharedTask = DBState.db.translatorType === 'llm' && translationTaskKey
            ? sharedTranslationTasks.get(translationTaskKey)
            : undefined
        const matchingSharedTask = sharedTask?.cacheKey === cacheKey
            ? sharedTask
            : undefined
        // An in-flight retranslation supersedes the older durable cache. A
        // remounted body must rejoin it instead of rendering that stale value
        // and dropping its loading state.
        const needsTranslation = matchingSharedTask !== undefined
            || DBState.db.translatorType !== 'llm'
            || regenerate
            || cacheKey === null
            || await getLLMCache(cacheKey) === null
        if (!needsTranslation) {
            renderAbortController.signal.throwIfAborted()
            return await task(renderAbortController.signal)
        }

        // Do not start new work after the body has gone away. LLM requests
        // which were already started are handled separately in dispose() so
        // they can finish and populate the translation cache.
        if (disposed) renderAbortController.signal.throwIfAborted()
        const abortController = matchingSharedTask?.abortController ?? new AbortController()
        translationAbortControllers.set(abortController, {
            persistOnDispose: DBState.db.translatorType === 'llm',
        })
        updateTranslationCanceller()
        activeTranslationTasks += 1
        onTranslationTaskChange(1)
        try {
            let taskPromise: Promise<string>
            if (matchingSharedTask) {
                taskPromise = matchingSharedTask.promise
            }
            else {
                taskPromise = task(abortController.signal)
                if (DBState.db.translatorType === 'llm' && translationTaskKey) {
                    const nextSharedTask: SharedTranslationTask = {
                        cacheKey,
                        promise: taskPromise,
                        abortController,
                    }
                    sharedTranslationTasks.set(translationTaskKey, nextSharedTask)
                    notifySharedTranslationTasks()
                    const clearSharedTask = () => {
                        if (sharedTranslationTasks.get(translationTaskKey) !== nextSharedTask) return
                        sharedTranslationTasks.delete(translationTaskKey)
                        if (document.visibilityState === 'hidden') {
                            suspendedTranslationTaskKeys.add(translationTaskKey)
                        }
                        notifySharedTranslationTasks()
                    }
                    void taskPromise.then(clearSharedTask, clearSharedTask)
                }
            }
            const result = await taskPromise
            // A persistent LLM request may finish after its chat body has been
            // disposed so translateHTML can store the result. Stop before any
            // detached Markdown/DOM rendering continues.
            if (disposed) renderAbortController.signal.throwIfAborted()
            return result
        }
        finally {
            translationAbortControllers.delete(abortController)
            updateTranslationCanceller()
            // dispose() already released every task reported to the parent.
            if (!disposed) {
                activeTranslationTasks = Math.max(0, activeTranslationTasks - 1)
                onTranslationTaskChange(-1)
            }
        }
    }

    function dispose() {
        if (disposed) return
        disposed = true
        renderAbortController.abort()
        // Navigating away should not turn an already-issued LLM translation
        // into "Generation job aborted". Detached revenant jobs finish in the
        // background and populate the cache; explicit user cancellation still
        // calls cancelTranslations() with persistent tasks included.
        cancelTranslations(false)
        translationAbortControllers.clear()
        updateTranslationCanceller()
        while (activeTranslationTasks > 0) {
            activeTranslationTasks -= 1
            onTranslationTaskChange(-1)
        }
    }

    async function renderTranslation(options: {
        data: string
        charArg: string | simpleCharacterArgument | null
        chatId: number
        retranslate: boolean
        translationCacheKey: string | null
        parseMarkdown: ParseMessageMarkdown
        translationTaskKey: string
    }): Promise<string> {
        let html: string
        if (
            DBState.db.translatorType === 'llm'
            && DBState.db.translateBeforeHTMLFormatting
        ) {
            const masked = maskUntranslatable(options.data)
            const cacheKey = options.translationCacheKey ?? masked.source
            const translatedData = await runTranslationTask(
                (signal) => translateHTML(
                    masked.source,
                    false,
                    options.charArg,
                    options.chatId,
                    options.retranslate,
                    signal,
                ),
                cacheKey,
                options.retranslate,
                options.translationTaskKey,
            )
            // Outside the shared task, so a rejoining body restores its own elements.
            html = await options.parseMarkdown(masked.restore(translatedData), 'notrim')
        }
        else {
            const llm = DBState.db.translatorType === 'llm'
            let marked = options.translationCacheKey
            let restore = (translated: string) => translated
            // A masked known key needs the current render to restore from.
            if (marked == null || (llm && hasTranslationPlaceholders(marked))) {
                const rendered = await options.parseMarkdown(options.data, 'pretranslate')
                const masked = llm
                    ? maskUntranslatable(rendered)
                    : { source: rendered, restore }
                marked ??= masked.source
                restore = masked.restore
            }
            const source = marked
            const cacheKey = llm ? source : null
            const translated = await runTranslationTask(
                (signal) => translateHTML(
                    source,
                    false,
                    options.charArg,
                    options.chatId,
                    options.retranslate,
                    signal,
                ),
                cacheKey,
                options.retranslate,
                options.translationTaskKey,
            )
            html = await postTranslationParse(restore(translated))
        }
        return html
    }

    function isTranslationBusy(
        translationPending: boolean,
        retranslate: boolean,
        translationTaskKey = '',
    ): boolean {
        trackSharedTranslationTasks()
        return activeTranslationTasks > 0
            || translationPending
            || retranslate
            || hasSharedTranslationTask(translationTaskKey)
    }

    function getActiveTranslationCacheKey(translationTaskKey: string): string | null {
        trackSharedTranslationTasks()
        return sharedTranslationTasks.get(translationTaskKey)?.cacheKey ?? null
    }

    return {
        beginRender,
        getCacheRevision,
        dispose,
        getActiveTranslationCacheKey,
        isDisposed: () => disposed,
        isTranslationBusy,
        renderTranslation,
    }
}
