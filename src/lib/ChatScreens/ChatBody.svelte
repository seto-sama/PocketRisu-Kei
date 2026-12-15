<script lang="ts">
    import isEqual from 'fast-deep-equal'
    import { getChatBackground } from './chatBackground'
    import { INLAY_VIEWER_ID_ATTRIBUTE } from 'src/ts/util/inlayTokens'
    import { DBState } from 'src/ts/stores.svelte'
    import { alertError } from '../../ts/alert.svelte'
    import { onDestroy, tick, untrack } from 'svelte'
    import { addMetadataToElement, prepareMarkdownSource, renderPreparedMarkdown } from '../../ts/parser/parser'
    import { isChatImagePreloadingEnabled, preloadRenderedChatImages } from '../../ts/parser/chatImagePreload'
    import {
        preloadInlayAssets,
        preloadInlayAssetsWhenNear,
        resolveInlayPlaceholders,
    } from '../../ts/parser/inlayRender'
    import { replaceBrokenChatImage } from '../../ts/parser/imageNotice'
    import { resolveBareAssetImages } from '../../ts/parser/chatAssets.svelte'
    import { trimMarkdown } from '../../ts/parser/htmlSanitize'
    import type { MarkdownRenderMode, simpleCharacterArgument } from '../../ts/parser/types'
    import { createChatBodyRenderController } from './chatBodyRenderController.svelte'
    import type {
        RevenantChatTranslationRecovery,
        RevenantChatTranslationRecoverySnapshot,
    } from 'src/ts/process/revenant/recovery'
    import { getLLMTranslationCacheRevision } from 'src/ts/translator/translationCache'
    import {
        getChatBodyRenderCache,
        setChatBodyRenderCache,
        waitForChatBodyRenderCacheCommit,
    } from './chatBodyRenderCache'
    import { createLatestTaskQueue } from './latestTaskQueue'
    import { StreamingMarkdownBlockRenderer, type StreamingMarkdownRender } from './streamingMarkdownBlocks'
    import { isRenderedTextLikelyDifferentFromUiLanguage } from 'src/ts/translator/textLanguage'
    import { getTranslationSourceKey } from 'src/ts/translator/translationMask'

    interface Props {
        character?: simpleCharacterArgument | string | null
        firstMessage?: boolean
        idx?: number
        msgDisplay?: string
        role: string | null
        translated: boolean
        retranslate: boolean
        onTranslationTaskChange?: (delta: 1 | -1) => void
        onTranslationCancelAvailabilityChange?: (cancel: (() => void) | null) => void
        onBodyReplace?: (followLayout: boolean) => (() => void) | null
        bodyRoot?: HTMLElement | null
        modelShortName: string
        translationRevision?: number
        isStreamingDisplay?: boolean
        renderRevision?: string
        renderCacheKey?: string
        translationTaskKey?: string
        revenantTranslationRecovery: RevenantChatTranslationRecovery
        revenantTranslationRecoverySnapshot: RevenantChatTranslationRecoverySnapshot
        translationPending?: boolean
        autoTranslationSuppressed?: boolean
        translationCacheOnly?: boolean
        lastOutputAutoTranslationCandidate?: boolean
        showTranslationSource?: boolean
        adjacentSwipeMessages?: readonly string[]
    }

    let {
        character = null,
        idx = 0,
        firstMessage = false,
        msgDisplay,
        role,
        translated = $bindable(false),
        retranslate = $bindable(false),
        onTranslationTaskChange = () => {},
        onTranslationCancelAvailabilityChange = () => {},
        onBodyReplace = () => null,
        bodyRoot,
        modelShortName = '',
        translationRevision = 0,
        isStreamingDisplay = false,
        renderRevision = '',
        renderCacheKey = '',
        translationTaskKey = '',
        revenantTranslationRecovery,
        revenantTranslationRecoverySnapshot,
        translationPending = false,
        autoTranslationSuppressed = false,
        translationCacheOnly = false,
        lastOutputAutoTranslationCandidate = false,
        showTranslationSource = false,
        adjacentSwipeMessages = [],
    }: Props = $props()

    let lastParsed = ''
    let lastCharArg: string | simpleCharacterArgument = null
    let lastChatId = -10
    let lastTranslationRevision = -1
    let lastRenderRevision = ''
    let lastTranslationCacheKey: string | null | undefined
    let ordinaryTranslationCacheKey: {
        data: string
        chatId: number
        translationRevision: number
        renderRevision: string
        role: string | null
        firstMessage: boolean
        key: string
    } | null = null
    let lastParsedTranslated = $state(false)
    let completedRender: {
        data: string
        charArg: string | simpleCharacterArgument | null
        chatId: number
        translationRevision: number
        renderRevision: string
        translationCacheKey: string | null | undefined
        translated: boolean
        showTranslationSource: boolean
        role: string | null
        firstMessage: boolean
    } | null = null
    interface MarkParsingRequest {
        data: string
        charArg: string | simpleCharacterArgument | null
        chatId: number
        translated: boolean
        retranslate: boolean
        translationRevision: number
        cacheRevision: number
        renderRevision: string
        renderCacheKey: string
        translationTaskKey: string
        streaming: boolean
        recoverySnapshot: RevenantChatTranslationRecoverySnapshot
        role: string | null
        firstMessage: boolean
        allowCachedTranslationStateRestore: boolean
        autoTranslationSuppressed: boolean
        translationCacheOnly: boolean
        lastOutputAutoTranslationCandidate: boolean
        showTranslationSource: boolean
        postRenderStateUpdates?: Array<() => void>
        streamingRender?: StreamingMarkdownRender
    }
    interface ChatBodyRenderResult {
        html: string
        streamingRender?: StreamingMarkdownRender
    }
    let currentMarkParsingPromise: Promise<ChatBodyRenderResult> | null = null
    let currentMarkParsingRequest: MarkParsingRequest | null = null
    let committedRender = $state<ChatBodyRenderResult | null>(null)
    let translationPreview = $state.raw<{ promise: Promise<ChatBodyRenderResult>; html: string } | null>(null)
    let committedRenderPromise: Promise<ChatBodyRenderResult> | null = null
    let stopInlayPreloadObservation = () => {}
    let stopInlayPlaceholderObservation = () => {}
    // Publishing state must not re-render HTML already committed for that state.
    let skipNextTranslatedRender: boolean | null = null
    const renderController = createChatBodyRenderController(
        delta => onTranslationTaskChange(delta),
        cancel => onTranslationCancelAvailabilityChange(cancel),
    )
    const background = getChatBackground()
    const streamingBlockRenderer = new StreamingMarkdownBlockRenderer()
    const runMarkParsingRequest = async (request: MarkParsingRequest): Promise<ChatBodyRenderResult> => {
        const preloadImages = isChatImagePreloadingEnabled() && !request.streaming
        const [html] = await Promise.all([markParsing(request), preloadImages && preloadInlayAssets(request.data)])
        return {
            html: preloadImages ? await preloadRenderedChatImages(html, resolveBareAssetImages) : html,
            streamingRender: request.streamingRender,
        }
    }
    const markParsingQueue = createLatestTaskQueue<MarkParsingRequest, ChatBodyRenderResult>(runMarkParsingRequest)
    onDestroy(() => {
        stopInlayPreloadObservation()
        stopInlayPlaceholderObservation()
        markParsingQueue.destroy()
        renderController.dispose()
    })

    async function markParsing(request: MarkParsingRequest, tries = 0): Promise<string> {
        const {
            data,
            charArg,
            chatId: chatID,
            streaming: requestStreaming,
            translated: requestTranslated,
            retranslate: requestRetranslate,
            translationRevision: requestTranslationRevision,
            renderRevision: requestRenderRevision,
            renderCacheKey: requestRenderCacheKey,
            translationTaskKey: currentTranslationTaskKey,
            role: requestRole,
            firstMessage: requestFirstMessage,
            showTranslationSource: requestShowTranslationSource,
            autoTranslationSuppressed: requestAutoTranslationSuppressed,
            translationCacheOnly: requestTranslationCacheOnly,
            lastOutputAutoTranslationCandidate: requestLastOutputAutoTranslationCandidate,
        } = request
        if (!requestStreaming) streamingBlockRenderer.reset()
        const isCurrentRenderRequest = () => currentMarkParsingRequest === request
        const queuePostRenderStateUpdate = (update: () => void) => {
            request.postRenderStateUpdates ??= []
            request.postRenderStateUpdates.push(update)
        }
        const recoverySnapshot = { ...request.recoverySnapshot }
        const activeTranslationCacheKey = renderController.getActiveTranslationCacheKey(currentTranslationTaskKey)
        const translationRecoveryPending =
            !requestAutoTranslationSuppressed && (recoverySnapshot.pending || activeTranslationCacheKey !== null)
        const recoveryCacheKey = recoverySnapshot.cacheKey
        let translationCacheKey =
            recoveryCacheKey ??
            activeTranslationCacheKey ??
            (ordinaryTranslationCacheKey &&
            ordinaryTranslationCacheKey.data === data &&
            ordinaryTranslationCacheKey.chatId === chatID &&
            ordinaryTranslationCacheKey.translationRevision === requestTranslationRevision &&
            ordinaryTranslationCacheKey.renderRevision === requestRenderRevision &&
            ordinaryTranslationCacheKey.role === requestRole &&
            ordinaryTranslationCacheKey.firstMessage === requestFirstMessage
                ? ordinaryTranslationCacheKey.key
                : null)
        let renderTranslated = requestTranslated
        const invalidated = renderController.beginRender({
            streaming: requestStreaming,
            translationPending: translationRecoveryPending,
        })
        if (
            completedRender &&
            !invalidated &&
            !requestRetranslate &&
            completedRender.data === data &&
            isEqual(completedRender.charArg, charArg) &&
            completedRender.chatId === chatID &&
            completedRender.translationRevision === requestTranslationRevision &&
            completedRender.renderRevision === requestRenderRevision &&
            completedRender.translationCacheKey === recoveryCacheKey &&
            completedRender.translated === requestTranslated &&
            completedRender.showTranslationSource === requestShowTranslationSource &&
            completedRender.role === requestRole &&
            completedRender.firstMessage === requestFirstMessage
        ) {
            return lastParsed
        }
        const persistentRender =
            requestRenderCacheKey && !requestRetranslate && !translationRecoveryPending && !requestStreaming
                ? getChatBodyRenderCache(
                      requestRenderCacheKey,
                      data,
                      getLLMTranslationCacheRevision(),
                      request.allowCachedTranslationStateRestore ? undefined : requestTranslated,
                  )
                : null
        let translatedStateUpdate: boolean | null = null
        function finish(html: string, isTranslated = false) {
            if (!isCurrentRenderRequest()) return html
            lastParsed = html
            lastParsedTranslated = isTranslated
            completedRender = {
                data,
                charArg,
                chatId: chatID,
                translationRevision: requestTranslationRevision,
                renderRevision: request.renderRevision,
                translationCacheKey: recoveryCacheKey,
                translated: isTranslated,
                showTranslationSource: requestShowTranslationSource,
                role: requestRole,
                firstMessage: requestFirstMessage,
            }
            if (!persistentRender && request.renderCacheKey && !requestStreaming && !translationRecoveryPending) {
                setChatBodyRenderCache(request.renderCacheKey, {
                    sourceData: data,
                    html,
                    translated: isTranslated,
                    translationCacheKey: translationCacheKey ?? null,
                    translationCacheRevision: getLLMTranslationCacheRevision(),
                })
            }
            const nextTranslated = translatedStateUpdate
            if (nextTranslated !== null) {
                queuePostRenderStateUpdate(() => {
                    if (msgDisplay === data && isCurrentRenderRequest()) {
                        skipNextTranslatedRender = nextTranslated
                        translated = nextTranslated
                    }
                })
            }
            return html
        }

        if (persistentRender) {
            await waitForChatBodyRenderCacheCommit(persistentRender.html.length)
            if (!isCurrentRenderRequest()) return lastParsed || persistentRender.html
            if (requestTranslated !== persistentRender.translated) translatedStateUpdate = persistentRender.translated
            return finish(persistentRender.html, persistentRender.translated)
        }
        // Translation lookup and the visible message must run editDisplay only once.
        let preparedOriginal: Promise<string> | undefined
        function prepare(value: string, mode: MarkdownRenderMode) {
            const original = value === data && mode !== 'back'
            if (original && preparedOriginal) return preparedOriginal
            const source = prepareMarkdownSource(
                value,
                charArg,
                mode,
                chatID,
                { firstmsg: requestFirstMessage, chatRole: requestRole },
                { inlineThoughts: requestStreaming },
            )
            if (original) preparedOriginal = source
            return source
        }
        const parseMessageMarkdown = async (value: string, mode: MarkdownRenderMode) =>
            renderPreparedMarkdown(await prepare(value, mode), mode)
        const mode = 'notrim'
        let parsedOriginal: string | null = null
        try {
            if (
                !isEqual(lastCharArg, charArg) ||
                chatID !== lastChatId ||
                requestTranslationRevision !== lastTranslationRevision ||
                requestRenderRevision !== lastRenderRevision ||
                recoveryCacheKey !== lastTranslationCacheKey ||
                invalidated
            ) {
                try {
                    let effectiveLastOutputAutoTranslationEligible = false
                    if (
                        requestLastOutputAutoTranslationCandidate &&
                        !requestTranslated &&
                        !requestAutoTranslationSuppressed
                    ) {
                        parsedOriginal = await parseMessageMarkdown(data, mode)
                        effectiveLastOutputAutoTranslationEligible = isRenderedTextLikelyDifferentFromUiLanguage(
                            trimMarkdown(parsedOriginal),
                            DBState.db.language,
                        )
                    }
                    const translateText = await revenantTranslationRecovery.shouldDisplayTranslation(recoverySnapshot, {
                        data,
                        translated:
                            requestTranslated ||
                            (!requestAutoTranslationSuppressed && activeTranslationCacheKey !== null),
                        streaming: requestStreaming,
                        translationCacheOnly: requestTranslationCacheOnly,
                        autoTranslationSuppressed: requestAutoTranslationSuppressed,
                        lastOutputAutoTranslationEligible: effectiveLastOutputAutoTranslationEligible,
                        parseMarkdown: parseMessageMarkdown,
                    })
                    // Record inspection identity after recovery resolves so concurrent renders inspect the current snapshot.
                    lastCharArg = charArg
                    lastChatId = chatID
                    lastTranslationRevision = requestTranslationRevision
                    lastRenderRevision = requestRenderRevision
                    lastTranslationCacheKey = recoveryCacheKey
                    translationCacheKey = recoverySnapshot.cacheKey
                    if (!recoverySnapshot.pending && translationCacheKey) {
                        ordinaryTranslationCacheKey = {
                            data,
                            chatId: chatID,
                            translationRevision: requestTranslationRevision,
                            renderRevision: requestRenderRevision,
                            role: requestRole,
                            firstMessage: requestFirstMessage,
                            key: translationCacheKey,
                        }
                    }
                    renderTranslated = translateText

                    if (requestTranslated !== translateText) {
                        // Publishing translation state before its HTML is ready would trigger another parse.
                        translatedStateUpdate = translateText
                    }
                } catch (error) {
                    console.error(error)
                }
            }
            if (requestStreaming && renderTranslated) {
                queuePostRenderStateUpdate(() => {
                    if (msgDisplay === data && isCurrentRenderRequest()) translated = false
                })
                renderTranslated = false
            }
            if (DBState.db.translator && !requestStreaming && (requestRetranslate || renderTranslated)) {
                // A remounted message has no previous DOM for the loading blur.
                if (translationRecoveryPending && !untrack(() => committedRender)) {
                    parsedOriginal ??= await parseMessageMarkdown(data, mode)
                    if (isCurrentRenderRequest() && currentMarkParsingPromise) {
                        await commitRender({ html: parsedOriginal }, currentMarkParsingPromise)
                    }
                }
                const transResult = await renderController.renderTranslation({
                    data,
                    charArg,
                    chatId: chatID,
                    retranslate: requestRetranslate,
                    translationCacheKey,
                    parseMarkdown: parseMessageMarkdown,
                    translationTaskKey: currentTranslationTaskKey,
                    showSource: requestShowTranslationSource,
                    waitForRecovery: recoverySnapshot.pending
                        ? async publish => {
                              const recovered = await revenantTranslationRecovery.waitForResult(
                                  recoverySnapshot,
                                  publish,
                              )
                              return recovered || requestTranslated || requestRetranslate
                          }
                        : undefined,
                    onPreview: DBState.db.showTranslationLoading
                        ? undefined
                        : html => {
                              if (isCurrentRenderRequest() && currentMarkParsingPromise) {
                                  translationPreview = { promise: currentMarkParsingPromise, html }
                              }
                          },
                })
                if (transResult !== null) {
                    lastCharArg = charArg

                    if (!translationCacheKey && DBState.db.translatorType === 'llm') {
                        translationCacheKey = getTranslationSourceKey(
                            DBState.db.translateBeforeHTMLFormatting
                                ? data
                                : await parseMessageMarkdown(data, 'pretranslate'),
                        )
                    }
                    queuePostRenderStateUpdate(() => {
                        if (isCurrentRenderRequest()) retranslate = false
                    })
                    await revenantTranslationRecovery.acknowledgeResolved(recoverySnapshot)

                    return finish(transResult, true)
                }
                translatedStateUpdate = false
            }
            if (requestStreaming) {
                const contextKey = [
                    chatID,
                    requestTranslationRevision,
                    requestRenderRevision,
                    requestRole ?? '',
                    Number(requestFirstMessage),
                ].join(':')
                request.streamingRender = await streamingBlockRenderer.render(
                    await prepare(data, mode),
                    contextKey,
                    source => renderPreparedMarkdown(source, mode),
                )
                lastCharArg = charArg
                return finish(request.streamingRender.html)
            }
            const html =
                parsedOriginal ??
                (await streamingBlockRenderer.renderFinal(data, source => parseMessageMarkdown(source, mode)))
            lastCharArg = charArg
            return finish(html)
        } catch (error) {
            if (error instanceof Error && error.name === 'AbortError') {
                if (renderController.isDisposed()) return lastParsed || data
                if (isCurrentRenderRequest()) {
                    retranslate = false
                    translated = false
                }
                return finish(await parseMessageMarkdown(data, mode))
            }
            if (tries < 3) return markParsing(request, tries + 1)
            alertError(error)
            return finish(data)
        }
    }

    // Covers renders that skipped image preloading, such as streaming.
    const checkImg = () => {
        if (!bodyRoot) {
            return
        }
        void resolveBareAssetImages(bodyRoot, img => {
            // A load that already failed was skipped by the chat error handler while this lookup ran.
            if (img.complete && img.naturalWidth === 0) replaceBrokenChatImage(img)
        })
    }

    let markParsingResult = $derived.by(() => {
        const data = msgDisplay
        const charArg = character
        const chatId = idx
        const translatedState = translated
        // Allow first-render cache restores until the user changes the pending translation toggle.
        const allowCachedTranslationStateRestore =
            completedRender === null &&
            (currentMarkParsingRequest === null || currentMarkParsingRequest.translated === translatedState)
        const request: MarkParsingRequest = {
            data,
            charArg,
            chatId,
            translated: translatedState,
            retranslate,
            translationRevision,
            cacheRevision: renderController.getCacheRevision(),
            renderRevision,
            renderCacheKey,
            translationTaskKey,
            streaming: isStreamingDisplay,
            recoverySnapshot: revenantTranslationRecoverySnapshot,
            role,
            firstMessage,
            allowCachedTranslationStateRestore,
            autoTranslationSuppressed,
            translationCacheOnly,
            lastOutputAutoTranslationCandidate,
            showTranslationSource,
        }
        if (
            currentMarkParsingPromise &&
            skipNextTranslatedRender === translatedState &&
            currentMarkParsingRequest?.cacheRevision === request.cacheRevision &&
            currentMarkParsingRequest.renderRevision === request.renderRevision &&
            currentMarkParsingRequest.renderCacheKey === request.renderCacheKey
        ) {
            skipNextTranslatedRender = null
            Object.assign(currentMarkParsingRequest, request)
            return currentMarkParsingPromise
        }
        skipNextTranslatedRender = null
        if (
            currentMarkParsingPromise &&
            currentMarkParsingRequest &&
            currentMarkParsingRequest.data === request.data &&
            isEqual(currentMarkParsingRequest.charArg, request.charArg) &&
            currentMarkParsingRequest.chatId === request.chatId &&
            currentMarkParsingRequest.translated === request.translated &&
            currentMarkParsingRequest.retranslate === request.retranslate &&
            currentMarkParsingRequest.translationRevision === request.translationRevision &&
            currentMarkParsingRequest.cacheRevision === request.cacheRevision &&
            currentMarkParsingRequest.translationTaskKey === request.translationTaskKey &&
            currentMarkParsingRequest.streaming === request.streaming &&
            isEqual(currentMarkParsingRequest.recoverySnapshot, request.recoverySnapshot) &&
            currentMarkParsingRequest.role === request.role &&
            currentMarkParsingRequest.firstMessage === request.firstMessage &&
            currentMarkParsingRequest.autoTranslationSuppressed === request.autoTranslationSuppressed &&
            currentMarkParsingRequest.lastOutputAutoTranslationCandidate ===
                request.lastOutputAutoTranslationCandidate &&
            currentMarkParsingRequest.showTranslationSource === request.showTranslationSource &&
            currentMarkParsingRequest.renderRevision === request.renderRevision &&
            currentMarkParsingRequest.renderCacheKey === request.renderCacheKey
        ) {
            return currentMarkParsingPromise
        }
        const previousRequest = currentMarkParsingRequest
        const completesStreaming =
            previousRequest?.streaming === true &&
            !request.streaming &&
            previousRequest.chatId === request.chatId &&
            previousRequest.role === request.role
        currentMarkParsingRequest = request
        const promise =
            request.streaming || completesStreaming
                ? markParsingQueue.enqueue(request)
                : (() => {
                      // User-visible transitions should bypass a long streaming parse.
                      markParsingQueue.clearPending()
                      return runMarkParsingRequest(request)
                  })()
        currentMarkParsingPromise = promise
        void promise.then(
            async () => {
                // Wait for HTML to commit before publishing bindable state, avoiding a duplicate parse.
                await tick()
                if (currentMarkParsingPromise !== promise || currentMarkParsingRequest !== request) return
                const updates = request.postRenderStateUpdates?.splice(0) ?? []
                for (const update of updates) update()
            },
            () => {},
        )
        return currentMarkParsingPromise
    })

    $effect(() => {
        const root = bodyRoot
        const swipeMessages = adjacentSwipeMessages
        stopInlayPreloadObservation()
        stopInlayPreloadObservation = root ? preloadInlayAssetsWhenNear(root, swipeMessages) : () => {}
    })

    const previewHtml = $derived(
        !DBState.db.showTranslationLoading && translationPreview?.promise === markParsingResult
            ? translationPreview?.html
            : null,
    )
    const translationLoading = $derived(
        DBState.db.showTranslationLoading &&
            (translationPending || retranslate || (translated && !lastParsedTranslated)),
    )
    $effect(() => {
        const root = bodyRoot
        if (!root || !translationLoading) return
        root.setAttribute('aria-busy', 'true')
        root.setAttribute('data-chat-translation-loading', '')
        return () => {
            root.removeAttribute('aria-busy')
            root.removeAttribute('data-chat-translation-loading')
        }
    })

    async function commitRender(result: ChatBodyRenderResult, promise: Promise<ChatBodyRenderResult>) {
        // A cached inlay can beat the module CSS that constrains its size.
        if (background?.pending && result.html.includes(INLAY_VIEWER_ID_ATTRIBUTE)) {
            while (background.pending) await background.pending
        }
        if (committedRenderPromise !== promise || renderController.isDisposed()) return
        stopInlayPlaceholderObservation()
        const finishingPreview = Boolean(previewHtml)
        const preservePosition = finishingPreview || (committedRender && !isStreamingDisplay)
        const releaseBodyReplaceHold = preservePosition ? untrack(() => onBodyReplace(finishingPreview)) : null
        translationPreview = null
        committedRender = result
        await tick()
        if (finishingPreview) releaseBodyReplaceHold?.()
        else if (releaseBodyReplaceHold) {
            // Browser layout clamps scroll after the swap, so release after that frame.
            requestAnimationFrame(() => requestAnimationFrame(releaseBodyReplaceHold))
        }
        if (committedRenderPromise !== promise || renderController.isDisposed()) return
        checkImg()
        if (bodyRoot) stopInlayPlaceholderObservation = resolveInlayPlaceholders(bodyRoot)
    }

    $effect(() => {
        const promise = markParsingResult
        committedRenderPromise = promise
        checkImg()
        void promise.then(
            result => commitRender(result, promise),
            () => {},
        )
    })
</script>

{#if previewHtml}
    {@html addMetadataToElement(trimMarkdown(previewHtml), modelShortName)}
{:else if committedRender}
    {#if committedRender.streamingRender && committedRender.streamingRender.stableBlocks.length > 0}
        {#each committedRender.streamingRender.stableBlocks as block (block.key)}
            {@html addMetadataToElement(trimMarkdown(block.html), modelShortName, false)}
        {/each}
        {@html addMetadataToElement(trimMarkdown(committedRender.streamingRender.tail.html), modelShortName)}
    {:else}
        {@html addMetadataToElement(trimMarkdown(committedRender.html), modelShortName)}
    {/if}
{/if}
