import { createLatestTaskQueue } from './latestTaskQueue'
import { createSubscriber } from 'svelte/reactivity'
import { DBState } from '../../ts/stores.svelte'
import { ParseMarkdown, postTranslationParse } from '../../ts/parser/parser'
import type { CbsConditions } from '../../ts/parser/cbsCore'
import type { MarkdownRenderMode, simpleCharacterArgument } from '../../ts/parser/types'
import { composeBilingualHtml } from '../../ts/translator/bilingual'
import { getLLMCache, subscribeLLMTranslationCache } from '../../ts/translator/translationCache'
import { createTranslationProgress } from '../../ts/translator/translationProgress'
import { translateHTML } from '../../ts/translator/translator'
import {
    hasTranslationPlaceholders,
    maskUntranslatable,
    type MaskedTranslationSource,
    stripIncompleteTranslationPlaceholder,
} from '../../ts/translator/translationMask'

type ParseMessageMarkdown = (data: string, mode: MarkdownRenderMode) => Promise<string>

type SnapshotListener = (text: string) => void

interface SharedTranslationTask {
    progress: ReturnType<typeof createTranslationProgress<string>>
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
        task: (signal: AbortSignal, publish?: SnapshotListener) => Promise<string>,
        cacheKey: string | null,
        regenerate: boolean,
        translationTaskKey: string,
        onSnapshot?: SnapshotListener,
    ): Promise<string> {
        // Rendering derives asynchronously; await before mutating task state.
        await Promise.resolve()
        currentCacheKey = cacheKey
        const sharedTask = DBState.db.translatorType === 'llm' && translationTaskKey
            ? sharedTranslationTasks.get(translationTaskKey)
            : undefined
        const matchingSharedTask = sharedTask?.cacheKey === cacheKey
            ? sharedTask
            : undefined
        // Remounted bodies must rejoin retranslation rather than show an older cached result.
        const needsTranslation = matchingSharedTask !== undefined
            || DBState.db.translatorType !== 'llm'
            || regenerate
            || cacheKey === null
            || await getLLMCache(cacheKey) === null
        if (!needsTranslation) {
            renderAbortController.signal.throwIfAborted()
            return await task(renderAbortController.signal)
        }

        // Disposed bodies may finish existing LLM requests for caching, but must not start new work.
        if (disposed) renderAbortController.signal.throwIfAborted()
        const abortController = matchingSharedTask?.abortController ?? new AbortController()
        translationAbortControllers.set(abortController, {
            persistOnDispose: DBState.db.translatorType === 'llm',
        })
        updateTranslationCanceller()
        activeTranslationTasks += 1
        onTranslationTaskChange(1)
        const progress = matchingSharedTask?.progress ?? createTranslationProgress<string>()
        const unsubscribe = onSnapshot && progress.subscribe(onSnapshot)
        try {
            let taskPromise: Promise<string>
            if (matchingSharedTask) {
                taskPromise = matchingSharedTask.promise
            }
            else {
                taskPromise = task(abortController.signal, onSnapshot ? progress.publish : undefined)
                if (DBState.db.translatorType === 'llm' && translationTaskKey) {
                    const nextSharedTask: SharedTranslationTask = {
                        cacheKey,
                        progress,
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
            // Disposed bodies may cache LLM results, but must not continue detached Markdown/DOM rendering.
            if (disposed) renderAbortController.signal.throwIfAborted()
            return result
        }
        finally {
            unsubscribe?.()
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
        // Navigation lets issued LLM requests populate the cache; explicit cancellation still aborts them.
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
        showSource?: boolean
        onPreview?: SnapshotListener
        waitForRecovery?: (publish?: SnapshotListener) => Promise<boolean>
    }): Promise<string | null> {
        const llm = DBState.db.translatorType === 'llm'
        const beforeHtml = llm && DBState.db.translateBeforeHTMLFormatting
        let source = options.translationCacheKey
        let restore: MaskedTranslationSource['restore'] = translated => translated
        if (beforeHtml || source == null || (llm && hasTranslationPlaceholders(source))) {
            const original = beforeHtml
                ? options.data
                : await options.parseMarkdown(options.data, 'pretranslate')
            const masked = llm ? maskUntranslatable(original) : { source: original, restore }
            source = beforeHtml ? masked.source : source ?? masked.source
            restore = masked.restore
        }

        function format(text: string) {
            return beforeHtml ? options.parseMarkdown(text, 'notrim') : postTranslationParse(text)
        }

        let finished = false
        const previews = llm && options.onPreview ? createLatestTaskQueue(async (text: string) => {
            const preview = restore(stripIncompleteTranslationPlaceholder(text), 'preview')
            if (!preview.trim()) return
            const html = await format(preview)
            if (!finished && !disposed && html.trim()) options.onPreview?.(html)
        }) : null
        const publish: SnapshotListener | undefined = previews ? snapshot => {
            // Incomplete markup can fail to parse until a later snapshot.
            if (!disposed) void previews.enqueue(snapshot).catch(() => {})
        } : undefined
        const input = source
        let translated: string
        try {
            if (options.waitForRecovery && !await options.waitForRecovery(publish)) return null
            translated = await runTranslationTask(
                (signal, publish) => translateHTML(
                    input, false, options.charArg, options.chatId, options.retranslate, signal, publish,
                ),
                llm ? options.translationCacheKey ?? input : null,
                options.retranslate,
                options.translationTaskKey,
                publish,
            )
        } finally {
            finished = true
            previews?.destroy()
        }
        const html = await format(restore(translated))
        if (!beforeHtml || !options.showSource) return html
        const sourceHtml = await options.parseMarkdown(options.data, 'notrim')
        return composeBilingualHtml(sourceHtml, html, DBState.db.translator)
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
