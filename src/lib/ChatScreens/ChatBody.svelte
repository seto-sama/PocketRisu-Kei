<script lang="ts">
    import isEqual from "fast-deep-equal"
    import { DBState } from 'src/ts/stores.svelte'
    import { alertError } from "../../ts/alert.svelte"
    import { onDestroy, tick, untrack } from 'svelte'
    import { addMetadataToElement, prepareMarkdownSource, renderPreparedMarkdown } from "../../ts/parser/parser"
    import { isChatImagePreloadingEnabled, preloadRenderedChatImages } from "../../ts/parser/chatImagePreload"
    import { preloadInlayAssets, preloadInlayAssetsWhenNear, resolveInlayPlaceholders } from "../../ts/parser/inlayRender"
    import { replaceBrokenChatImage } from "../../ts/parser/imageNotice"
    import { resolveBareAssetSrc } from "../../ts/parser/chatAssets.svelte"
    import { trimMarkdown } from "../../ts/parser/htmlSanitize"
    import type { CbsConditions } from "../../ts/parser/cbsCore"
    import type { MarkdownRenderMode, simpleCharacterArgument } from "../../ts/parser/types"
    import { getCurrentCharacter } from "src/ts/storage/database.svelte";
    import { createChatBodyRenderController, translationLoadingHTML } from "./chatBodyRenderController.svelte";
    import type { RevenantChatTranslationRecovery, RevenantChatTranslationRecoverySnapshot } from "src/ts/process/revenant/recovery";
    import { getLLMTranslationCacheRevision } from "src/ts/translator/translator";
    import { getChatBodyRenderCache, setChatBodyRenderCache, waitForChatBodyRenderCacheCommit } from "./chatBodyRenderCache";
    import { createLatestTaskQueue } from "./latestTaskQueue";
    import { StreamingMarkdownBlockRenderer, type StreamingMarkdownRender } from "./streamingMarkdownBlocks";
    import { isRenderedTextLikelyDifferentFromUiLanguage } from "src/ts/translator/textLanguage";
    import { getTranslationSourceKey } from "src/ts/translator/translationMask";

    interface Props {
        character?: simpleCharacterArgument|string|null
        firstMessage?: boolean
        idx?: number
        msgDisplay?: string
        role: string|null
        translated: boolean
        retranslate: boolean
        onTranslationTaskChange?: (delta:1|-1) => void
        onTranslationCancelAvailabilityChange?: (cancel: (() => void) | null) => void
        /** Called right before the body swaps between translation progress and its result; returns a release. */
        onTranslationLayoutChange?: () => (() => void) | null
        /** Called right before a settled body is replaced by a new render; returns a release. */
        onBodyReplace?: () => (() => void) | null
        bodyRoot?: HTMLElement|null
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
        onTranslationLayoutChange = () => null,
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
        adjacentSwipeMessages = [],
    }: Props =  $props()

    // svelte-ignore non_reactive_update
    let lastParsed = ''
    let lastCharArg:string|simpleCharacterArgument = null
    let lastChatId = -10
    let lastTranslationRevision = -1
    let lastRenderRevision = ''
    let lastTranslationCacheKey:string|null|undefined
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
        postRenderStateUpdates?: Array<() => void>
        streamingRender?: StreamingMarkdownRender
    }
    interface ChatBodyRenderResult {
        html: string
        streamingRender?: StreamingMarkdownRender
    }
    let currentMarkParsingPromise: Promise<ChatBodyRenderResult> | null = null
    let currentMarkParsingRequest: MarkParsingRequest | null = null
    let currentMarkParsingSettled = false
    let committedRender = $state<ChatBodyRenderResult | null>(null)
    let committedRenderPromise: Promise<ChatBodyRenderResult> | null = null
    let stopInlayPreloadObservation = () => {}
    let stopInlayPlaceholderObservation = () => {}
    // Publishing state must not re-render HTML already committed for that state.
    let skipNextTranslatedRender:boolean|null = null
    const renderController = createChatBodyRenderController(
        (delta) => onTranslationTaskChange(delta),
        (cancel) => onTranslationCancelAvailabilityChange(cancel),
    )
    const streamingBlockRenderer = new StreamingMarkdownBlockRenderer()
    const runMarkParsingRequest = async (request: MarkParsingRequest): Promise<ChatBodyRenderResult> => {
        const preloadImages = isChatImagePreloadingEnabled() && !request.streaming
        if (preloadImages) await preloadInlayAssets(request.data)
        const result: ChatBodyRenderResult = {
            html: await markParsing(
                request.data,
                request.charArg,
                request.chatId,
                undefined,
                request,
            ),
            streamingRender: request.streamingRender,
        }
        if (preloadImages) await preloadRenderedChatImages(result.html)
        return result
    }
    const markParsingQueue = createLatestTaskQueue<
        MarkParsingRequest,
        ChatBodyRenderResult
    >(runMarkParsingRequest)
    onDestroy(() => {
        finishTranslationLayoutHold()
        stopInlayPreloadObservation()
        stopInlayPlaceholderObservation()
        markParsingQueue.destroy()
        renderController.dispose()
    })

    function getCbsCondition(request?: MarkParsingRequest){
        try{
            const cbsConditions:CbsConditions = {
                firstmsg: request?.firstMessage ?? firstMessage ?? false,
                chatRole: request?.role ?? role,
            }
            return cbsConditions
        }
        catch(e){
            return {
                firstmsg: firstMessage ?? false,
                chatRole: null,
            }
        }
    }

    const markParsing = async (
        data: string,
        charArg: string | simpleCharacterArgument,
        chatID: number,
        tries?:number,
        requestContext?: MarkParsingRequest,
    ): Promise<string> => {
        const requestTranslated = requestContext?.translated ?? translated
        const requestRetranslate = requestContext?.retranslate ?? retranslate
        const requestTranslationRevision = requestContext?.translationRevision ?? translationRevision
        const requestRenderRevision = requestContext?.renderRevision ?? renderRevision
        const requestRenderCacheKey = requestContext?.renderCacheKey ?? renderCacheKey
        const requestStreaming = requestContext?.streaming ?? isStreamingDisplay
        const requestRole = requestContext?.role ?? role
        const requestFirstMessage = requestContext?.firstMessage ?? firstMessage
        if (!requestStreaming) streamingBlockRenderer.reset()
        const isCurrentRenderRequest = () =>
            requestContext === undefined || currentMarkParsingRequest === requestContext
        const queuePostRenderStateUpdate = (update: () => void) => {
            if (!requestContext) {
                update()
                return
            }
            requestContext.postRenderStateUpdates ??= []
            requestContext.postRenderStateUpdates.push(update)
        }
        // Cache-key discovery for ordinary auto-translation is render-local;
        // do not mutate the shared revenant snapshot passed down by Chat.
        const recoverySnapshot = {
            ...(requestContext?.recoverySnapshot ?? revenantTranslationRecoverySnapshot),
        }
        const requestAutoTranslationSuppressed = requestContext?.autoTranslationSuppressed
            ?? autoTranslationSuppressed
        const requestTranslationCacheOnly = requestContext?.translationCacheOnly ?? translationCacheOnly
        const requestLastOutputAutoTranslationCandidate = requestContext?.lastOutputAutoTranslationCandidate
            ?? lastOutputAutoTranslationCandidate
        const currentTranslationTaskKey = requestContext?.translationTaskKey ?? translationTaskKey
        const activeTranslationCacheKey = renderController.getActiveTranslationCacheKey(currentTranslationTaskKey)
        const translationRecoveryPending = !requestAutoTranslationSuppressed
            && (recoverySnapshot.pending || activeTranslationCacheKey !== null)
        const recoveryCacheKey = recoverySnapshot.cacheKey
        let translationCacheKey = recoveryCacheKey
            ?? activeTranslationCacheKey
            ?? (
                ordinaryTranslationCacheKey
                && ordinaryTranslationCacheKey.data === data
                && ordinaryTranslationCacheKey.chatId === chatID
                && ordinaryTranslationCacheKey.translationRevision === requestTranslationRevision
                && ordinaryTranslationCacheKey.renderRevision === requestRenderRevision
                && ordinaryTranslationCacheKey.role === requestRole
                && ordinaryTranslationCacheKey.firstMessage === requestFirstMessage
                    ? ordinaryTranslationCacheKey.key
                    : null
            )
        let renderTranslated = requestTranslated
        const renderPass = renderController.beginRender({
            streaming: requestStreaming,
            translationPending: translationRecoveryPending,
        })
        if (
            completedRender
            && !renderPass.invalidated
            && !requestRetranslate
            && completedRender.data === data
            && isEqual(completedRender.charArg, charArg)
            && completedRender.chatId === chatID
            && completedRender.translationRevision === requestTranslationRevision
            && completedRender.renderRevision === requestRenderRevision
            && completedRender.translationCacheKey === recoveryCacheKey
            && completedRender.translated === requestTranslated
            && completedRender.role === requestRole
            && completedRender.firstMessage === requestFirstMessage
        ) {
            return lastParsed
        }
        const persistentRender = requestRenderCacheKey && !requestRetranslate && !translationRecoveryPending && !requestStreaming
            ? getChatBodyRenderCache(
                requestRenderCacheKey,
                data,
                getLLMTranslationCacheRevision(),
                requestContext?.allowCachedTranslationStateRestore ? undefined : requestTranslated,
            )
            : null
        if (persistentRender) {
            // Spread cache-hit commits across frames to keep long rooms responsive in Firefox.
            await waitForChatBodyRenderCacheCommit(persistentRender.html.length)
            if (!isCurrentRenderRequest()) return lastParsed || persistentRender.html
            translationCacheKey = persistentRender.translationCacheKey
            renderTranslated = persistentRender.translated
            lastParsed = persistentRender.html
            lastParsedTranslated = persistentRender.translated
            completedRender = {
                data,
                charArg,
                chatId: chatID,
                translationRevision: requestTranslationRevision,
                renderRevision: requestRenderRevision,
                translationCacheKey: recoveryCacheKey,
                translated: persistentRender.translated,
                role: requestRole,
                firstMessage: requestFirstMessage,
            }
            if (requestTranslated !== persistentRender.translated) {
                queuePostRenderStateUpdate(() => {
                    if (msgDisplay === data && isCurrentRenderRequest()) {
                        skipNextTranslatedRender = persistentRender.translated
                        translated = persistentRender.translated
                    }
                })
            }
            return persistentRender.html
        }
        const parseMessageMarkdown = (
            value:string,
            mode:MarkdownRenderMode,
        ) => renderPass.parseMarkdown(value, charArg, mode, chatID, getCbsCondition(requestContext))
        let lastParsedQueue = ''
        let currentParsedTranslated = false
        let renderResultReady = false
        let translatedStateUpdate:boolean|null = null
        let mode = 'notrim' as const
        let parsedOriginalForLanguageDetection: string | null = null
        try {
            if((!isEqual(lastCharArg, charArg))
                || (chatID !== lastChatId)
                || (requestTranslationRevision !== lastTranslationRevision)
                || (requestRenderRevision !== lastRenderRevision)
                || (recoveryCacheKey !== lastTranslationCacheKey)
                || renderPass.invalidated){
                lastParsedQueue = ''
                try {
                    let effectiveLastOutputAutoTranslationEligible = false
                    if (
                        requestLastOutputAutoTranslationCandidate
                        && !requestTranslated
                        && !requestAutoTranslationSuppressed
                    ) {
                        parsedOriginalForLanguageDetection = await parseMessageMarkdown(data, mode)
                        effectiveLastOutputAutoTranslationEligible =
                            isRenderedTextLikelyDifferentFromUiLanguage(
                                trimMarkdown(parsedOriginalForLanguageDetection),
                                DBState.db.language,
                            )
                    }
                    const translateText =
                        await revenantTranslationRecovery.shouldDisplayTranslation(
                            recoverySnapshot,
                            {
                                data,
                                translated: requestTranslated
                                    || (!requestAutoTranslationSuppressed
                                        && activeTranslationCacheKey !== null),
                                streaming: requestStreaming,
                                translationCacheOnly: requestTranslationCacheOnly,
                                autoTranslationSuppressed: requestAutoTranslationSuppressed,
                                lastOutputAutoTranslationEligible: effectiveLastOutputAutoTranslationEligible,
                                parseMarkdown: parseMessageMarkdown,
                            },
                        )
                    // Record inspection identity after recovery resolves so concurrent renders inspect the current snapshot.
                    lastCharArg = charArg
                    lastChatId = chatID
                    const inspectedRenderRevision = requestRenderRevision
                    lastTranslationRevision = requestTranslationRevision
                    lastRenderRevision = inspectedRenderRevision
                    lastTranslationCacheKey = recoveryCacheKey
                    translationCacheKey = recoverySnapshot.cacheKey
                    if (!recoverySnapshot.pending && translationCacheKey) {
                        ordinaryTranslationCacheKey = {
                            data,
                            chatId: chatID,
                            translationRevision: requestTranslationRevision,
                            renderRevision: inspectedRenderRevision,
                            role: requestRole,
                            firstMessage: requestFirstMessage,
                            key: translationCacheKey,
                        }
                    }
                    renderTranslated = translateText

                    const lastTranslated = requestTranslated

                    if (lastTranslated !== translateText) {
                        // Publishing translation state before its HTML is ready would trigger another parse.
                        translatedStateUpdate = translateText
                    }
                } catch (error) {
                    console.error(error)
                }
            }
            if(requestStreaming && renderTranslated){
                queuePostRenderStateUpdate(() => {
                    if (msgDisplay === data && isCurrentRenderRequest()) translated = false
                })
                renderTranslated = false
            }
            if(DBState.db.translator && !requestStreaming && (requestRetranslate || renderTranslated)){
                const recoveryHasResult = await revenantTranslationRecovery.waitForResult(
                    recoverySnapshot,
                )
                const recoveryEndedWithoutResult = recoverySnapshot.pending
                    && !requestTranslated
                    && !requestRetranslate
                    && !recoveryHasResult
                if (!recoveryEndedWithoutResult) {
                    const transResult = await renderController.renderTranslation({
                        data,
                        charArg,
                        chatId: chatID,
                        retranslate: requestRetranslate,
                        translationCacheKey,
                        parseMarkdown: parseMessageMarkdown,
                        translationTaskKey: currentTranslationTaskKey,
                    })
                    lastParsedQueue = transResult
                    currentParsedTranslated = true
                    lastCharArg = charArg

                    if (!translationCacheKey && DBState.db.translatorType === 'llm') {
                        translationCacheKey = getTranslationSourceKey(DBState.db.translateBeforeHTMLFormatting
                            ? data
                            : await parseMessageMarkdown(data, 'pretranslate'))
                    }
                    queuePostRenderStateUpdate(() => {
                        if (isCurrentRenderRequest()) retranslate = false
                    })
                    await revenantTranslationRecovery.acknowledgeResolved(recoverySnapshot)

                    renderResultReady = true
                    return transResult
                }
                renderTranslated = false
                translatedStateUpdate = false
            }
            {
                let marked: string
                if (requestContext?.streaming && mode === 'notrim') {
                    const preparedSource = await prepareMarkdownSource(
                        data,
                        charArg,
                        mode,
                        chatID,
                        getCbsCondition(requestContext),
                        { inlineThoughts: true },
                    )
                    const contextKey = [
                        chatID,
                        requestContext.translationRevision,
                        requestContext.renderRevision,
                        requestContext.role ?? '',
                        requestContext.firstMessage ? 1 : 0,
                    ].join(':')
                    requestContext.streamingRender = await streamingBlockRenderer.render(
                        preparedSource,
                        contextKey,
                        source => renderPreparedMarkdown(source, mode),
                    )
                    marked = requestContext.streamingRender.html
                }
                else {
                    if (requestContext) requestContext.streamingRender = undefined
                    if (parsedOriginalForLanguageDetection !== null) {
                        streamingBlockRenderer.reset()
                        marked = parsedOriginalForLanguageDetection
                    }
                    else {
                        marked = await streamingBlockRenderer.renderFinal(
                            data,
                            source => parseMessageMarkdown(source, mode),
                        )
                    }
                }
                lastParsedQueue = marked
                currentParsedTranslated = false
                lastCharArg = charArg
                renderResultReady = true
                return marked
            }   
        } catch (error) {
            if (error instanceof Error && error.name === 'AbortError') {
                if (renderController.isDisposed()) return lastParsed || data
                if (isCurrentRenderRequest()) {
                    retranslate = false
                    translated = false
                }
                lastParsedQueue = await parseMessageMarkdown(data, mode)
                currentParsedTranslated = false
                renderResultReady = true
                return lastParsedQueue
            }
            if(tries > 2){

                alertError(error)
                lastParsedQueue = data
                currentParsedTranslated = false
                renderResultReady = true
                return data
            }
            return await markParsing(data, charArg, chatID, (tries ?? 0) + 1, requestContext)
        }
        finally{
            if (renderResultReady && isCurrentRenderRequest()) {
                const settledRenderRevision = requestContext?.renderRevision ?? renderRevision
                const settledRenderCacheKey = requestContext?.renderCacheKey ?? renderCacheKey
                lastParsed = lastParsedQueue
                lastParsedTranslated = currentParsedTranslated
                completedRender = {
                    data,
                    charArg,
                    chatId: chatID,
                    translationRevision: requestTranslationRevision,
                    renderRevision: settledRenderRevision,
                    translationCacheKey: recoveryCacheKey,
                    translated: currentParsedTranslated,
                    role: requestRole,
                    firstMessage: requestFirstMessage,
                }
                if (
                    settledRenderCacheKey
                    && !requestStreaming
                    && !translationRecoveryPending
                ) {
                    setChatBodyRenderCache(settledRenderCacheKey, {
                        sourceData: data,
                        html: lastParsedQueue,
                        translated: currentParsedTranslated,
                        translationCacheKey: translationCacheKey ?? null,
                        translationCacheRevision: getLLMTranslationCacheRevision(),
                    })
                }
                if (translatedStateUpdate !== null) {
                    queuePostRenderStateUpdate(() => {
                        if (msgDisplay === data && isCurrentRenderRequest()) {
                            skipNextTranslatedRender = translatedStateUpdate
                            translated = translatedStateUpdate!
                        }
                    })
                }
            }
        }
    }

    // Bare asset names in <img src> come from older asset prompts and bot HTML.
    const checkImg = () => {
        if(!bodyRoot){
            return
        }
        const imgs = bodyRoot.querySelectorAll('img:not([src^="data:"]):not([src^="http:"]):not([src^="https:"]):not([src^="blob:"]):not([src^="file:"]):not([src^="/"]):not([noimage]):not([data-asset-lookup])') as NodeListOf<HTMLImageElement>
        if(imgs.length === 0){
            return
        }
        const currentCharacter = getCurrentCharacter()
        const styl = currentCharacter.prebuiltAssetStyle
        imgs.forEach(async (img) => {
            const name = img.getAttribute('src') ?? ''
            img.setAttribute('data-asset-lookup', '')
            const src = name.length <= 200 && !name.includes(':')
                ? await resolveBareAssetSrc(name, currentCharacter)
                : null
            img.removeAttribute('data-asset-lookup')
            if(img.getAttribute('src') !== name){
                return
            }
            if(!src){
                img.setAttribute('noimage', 'true')
                // A load that already failed was skipped by the chat error handler while this lookup ran.
                if(img.complete && img.naturalWidth === 0) replaceBrokenChatImage(img)
                return
            }
            if(img.classList.length === 0){
                img.classList.add('root-loaded-image', 'root-loaded-image-' + styl)
            }
            img.src = src
        })
    }

    let markParsingResult = $derived.by(() => {
        const data = msgDisplay
        const charArg = character
        const chatId = idx
        const translatedState = translated
        // A fresh body may restore both its HTML and translated state from the
        // room cache. Once this body has rendered, or the requested state has
        // changed while its first render is in flight, a mismatched cache entry
        // must not undo the user's translation toggle.
        const allowCachedTranslationStateRestore = completedRender === null
            && (
                currentMarkParsingRequest === null
                || currentMarkParsingRequest.translated === translatedState
            )
        const request: MarkParsingRequest = {
            data,
            charArg,
            chatId,
            translated: translatedState,
            retranslate,
            translationRevision,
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
        }
        if (
            currentMarkParsingPromise
            && skipNextTranslatedRender === translatedState
        ) {
            skipNextTranslatedRender = null
            // Update the active request in place so revisions settled this tick apply to its cached HTML.
            if (currentMarkParsingRequest) {
                Object.assign(currentMarkParsingRequest, request)
            }
            else {
                currentMarkParsingRequest = request
            }
            return currentMarkParsingPromise
        }
        skipNextTranslatedRender = null
        if (
            currentMarkParsingPromise
            && currentMarkParsingRequest
            && currentMarkParsingRequest.data === request.data
            && isEqual(currentMarkParsingRequest.charArg, request.charArg)
            && currentMarkParsingRequest.chatId === request.chatId
            && currentMarkParsingRequest.translated === request.translated
            && currentMarkParsingRequest.retranslate === request.retranslate
            && currentMarkParsingRequest.translationRevision === request.translationRevision
            && currentMarkParsingRequest.renderRevision === request.renderRevision
            && currentMarkParsingRequest.renderCacheKey === request.renderCacheKey
            && currentMarkParsingRequest.translationTaskKey === request.translationTaskKey
            && currentMarkParsingRequest.streaming === request.streaming
            && isEqual(currentMarkParsingRequest.recoverySnapshot, request.recoverySnapshot)
            && currentMarkParsingRequest.role === request.role
            && currentMarkParsingRequest.firstMessage === request.firstMessage
            && currentMarkParsingRequest.autoTranslationSuppressed === request.autoTranslationSuppressed
            && currentMarkParsingRequest.lastOutputAutoTranslationCandidate === request.lastOutputAutoTranslationCandidate
        ) {
            return currentMarkParsingPromise
        }
        if (
            currentMarkParsingPromise
            && !currentMarkParsingSettled
            && currentMarkParsingRequest
            && currentMarkParsingRequest.data === request.data
            && isEqual(currentMarkParsingRequest.charArg, request.charArg)
            && currentMarkParsingRequest.chatId === request.chatId
            && currentMarkParsingRequest.translated === request.translated
            && currentMarkParsingRequest.retranslate === request.retranslate
            && currentMarkParsingRequest.translationRevision === request.translationRevision
            && currentMarkParsingRequest.translationTaskKey === request.translationTaskKey
            && currentMarkParsingRequest.streaming === request.streaming
            && isEqual(currentMarkParsingRequest.recoverySnapshot, request.recoverySnapshot)
            && currentMarkParsingRequest.role === request.role
            && currentMarkParsingRequest.firstMessage === request.firstMessage
            && currentMarkParsingRequest.autoTranslationSuppressed === request.autoTranslationSuppressed
            && currentMarkParsingRequest.lastOutputAutoTranslationCandidate === request.lastOutputAutoTranslationCandidate
        ) {
            // The in-flight render already uses the selected room's state; restarting it would duplicate work.
            currentMarkParsingRequest.renderRevision = request.renderRevision
            currentMarkParsingRequest.renderCacheKey = request.renderCacheKey
            return currentMarkParsingPromise
        }
        const previousRequest = currentMarkParsingRequest
        const completesStreaming = previousRequest?.streaming === true
            && !request.streaming
            && previousRequest.chatId === request.chatId
            && previousRequest.role === request.role
        currentMarkParsingRequest = request
        currentMarkParsingSettled = false
        const promise = request.streaming || completesStreaming
            ? markParsingQueue.enqueue(request)
            : (() => {
                // Swipe/edit/translation transitions are user-visible state
                // changes and must not wait behind a long streaming parse.
                markParsingQueue.clearPending()
                return runMarkParsingRequest(request)
            })()
        currentMarkParsingPromise = promise
        void promise.finally(() => {
            if (currentMarkParsingPromise === promise) currentMarkParsingSettled = true
        })
        void promise.then(async () => {
            // Wait for HTML to commit before publishing bindable state, avoiding a duplicate parse.
            await tick()
            if (currentMarkParsingPromise !== promise || currentMarkParsingRequest !== request) return
            const updates = request.postRenderStateUpdates?.splice(0) ?? []
            for (const update of updates) update()
        }, () => {})
        return currentMarkParsingPromise
    })

    $effect(() => {
        const root = bodyRoot
        const swipeMessages = adjacentSwipeMessages
        stopInlayPreloadObservation()
        stopInlayPreloadObservation = root
            ? preloadInlayAssetsWhenNear(root, swipeMessages)
            : () => {}
    })

    const translationInFlight = $derived(
        translationPending || retranslate || (translated && !lastParsedTranslated)
    )
    let previousTranslationInFlight: boolean | null = null
    let releaseTranslationLayoutHold: (() => void) | null = null
    let translationLayoutHoldFrame = 0
    function finishTranslationLayoutHold() {
        cancelAnimationFrame(translationLayoutHoldFrame)
        translationLayoutHoldFrame = 0
        releaseTranslationLayoutHold?.()
        releaseTranslationLayoutHold = null
    }

    $effect.pre(() => {
        const inFlight = translationInFlight
        const changed = previousTranslationInFlight !== null && previousTranslationInFlight !== inFlight
        previousTranslationInFlight = inFlight
        if (!changed) return
        untrack(() => {
            finishTranslationLayoutHold()
            releaseTranslationLayoutHold = onTranslationLayoutChange()
            // The result HTML commits through chained microtasks after this flush;
            // all of them land before the next frame, which still precedes paint.
            translationLayoutHoldFrame = requestAnimationFrame(finishTranslationLayoutHold)
        })
    })

    $effect(() => {
        const promise = markParsingResult
        stopInlayPlaceholderObservation()
        stopInlayPlaceholderObservation = () => {}
        committedRenderPromise = promise
        checkImg()
        void promise.then(async (result) => {
            if (committedRenderPromise !== promise) return
            const releaseBodyReplaceHold = committedRender && !isStreamingDisplay
                ? untrack(onBodyReplace)
                : null
            committedRender = result
            await tick()
            if (releaseBodyReplaceHold) {
                // The clamp happens in the browser's own layout of the frame
                // after the swap, so the hold must outlive that frame.
                requestAnimationFrame(() => requestAnimationFrame(releaseBodyReplaceHold))
            }
            if (committedRenderPromise !== promise) return
            checkImg()
            if (bodyRoot) {
                const cleanupPlaceholders = resolveInlayPlaceholders(bodyRoot)
                stopInlayPlaceholderObservation = cleanupPlaceholders
            }
        }, () => {})
    })
</script>

{#if DBState.db.showTranslationLoading && (translationPending || retranslate || (translated && !lastParsedTranslated))}
    {@html addMetadataToElement(trimMarkdown(translationLoadingHTML), modelShortName)}
{:else if committedRender}
    {#if committedRender.streamingRender && committedRender.streamingRender.stableBlocks.length > 0}
        {#each committedRender.streamingRender.stableBlocks as block (block.key)}
            {@html addMetadataToElement(trimMarkdown(block.html), modelShortName, false)}
        {/each}
        {@html addMetadataToElement(trimMarkdown(committedRender.streamingRender.tail.html), modelShortName)}
    {:else}
        {@html addMetadataToElement(trimMarkdown(committedRender.html), modelShortName)}
    {/if}
{:else}
    {@html addMetadataToElement(trimMarkdown(lastParsed), modelShortName)}
{/if}
