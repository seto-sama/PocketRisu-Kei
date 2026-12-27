<script lang="ts">
  import { valuesEqual } from '../../../shared/guardedDelta.mjs'
  import { getChatBackground } from './chatBackground'
  import { INLAY_VIEWER_ID_ATTRIBUTE } from 'src/ts/util/inlayTokens'
  import { DBState } from 'src/ts/stores.svelte'
  import { alertError } from '../../ts/alert.svelte'
  import { onDestroy, tick, untrack } from 'svelte'
  import { addMetadataToElement, prepareMarkdownSource, renderPreparedMarkdown } from '../../ts/parser/parser'
  import { isChatImagePreloadingEnabled, preloadRenderedChatImages } from '../../ts/parser/chatImagePreload'
  import { preloadInlayAssets, preloadInlayAssetsWhenNear, resolveInlayPlaceholders } from '../../ts/parser/inlayRender'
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
  import { StreamingMarkdownBlockRenderer, translationPreview, type RenderedBody } from './streamingMarkdownBlocks'
  import { isRenderedTextLikelyDifferentFromUiLanguage } from 'src/ts/translator/textLanguage'
  import { getMessageTranslationKey } from 'src/ts/translator/messageTranslationKey'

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
  function renderInput() {
    return {
      data: msgDisplay,
      charArg: character,
      chatId: idx,
      translated,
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
      autoTranslationSuppressed,
      lastOutputAutoTranslationCandidate,
      showTranslationSource,
    }
  }
  type RenderInput = ReturnType<typeof renderInput>
  type TranslationIdentity = Pick<
    RenderInput,
    'data' | 'chatId' | 'translationRevision' | 'renderRevision' | 'role' | 'firstMessage'
  >
  type Inspection = Pick<RenderInput, 'charArg' | 'chatId' | 'translationRevision' | 'renderRevision'> & {
    recoveryCacheKey: string | null
  }
  interface RenderRequest {
    input: RenderInput
    allowCachedTranslationStateRestore: boolean
    translationCacheOnly: boolean
  }
  let lastInspection: Inspection | null = null
  let ordinaryTranslationCacheKey: { identity: TranslationIdentity; key: string } | null = null
  let completedRender: {
    identity: TranslationIdentity & Inspection & Pick<RenderInput, 'showTranslationSource' | 'translated'>
    result: RenderedBody
  } | null = null
  let lastParsedTranslated = $state(false)
  let currentRequest: RenderRequest | null = null
  let currentPromise: Promise<RenderedBody> | null = null
  let committedRender = $state.raw<RenderedBody | null>(null)
  // Outlives its request so a replacement does not flash the original.
  let preview = $state.raw<RenderedBody | null>(null)
  const displayed = $derived((!DBState.db.showTranslationLoading && preview) || committedRender)
  let stopInlayPlaceholderObservation = () => {}
  const renderController = createChatBodyRenderController(
    delta => onTranslationTaskChange(delta),
    cancel => onTranslationCancelAvailabilityChange(cancel),
  )
  const background = getChatBackground()
  const streamingBlockRenderer = new StreamingMarkdownBlockRenderer()
  async function render(request: RenderRequest) {
    const { data, streaming } = request.input
    if (streaming || !isChatImagePreloadingEnabled()) return markParsing(request)
    const [result] = await Promise.all([markParsing(request), preloadInlayAssets(data)])
    return { ...result, html: await preloadRenderedChatImages(result.html, resolveBareAssetImages) }
  }
  const markParsingQueue = createLatestTaskQueue(render)
  onDestroy(() => {
    stopInlayPlaceholderObservation()
    markParsingQueue.destroy()
    renderController.dispose()
  })

  async function markParsing(request: RenderRequest, tries = 0): Promise<RenderedBody> {
    const {
      data,
      charArg,
      chatId,
      streaming,
      translated,
      retranslate,
      translationRevision,
      renderRevision,
      renderCacheKey,
      translationTaskKey,
      role,
      firstMessage,
      showTranslationSource,
      autoTranslationSuppressed,
      lastOutputAutoTranslationCandidate,
    } = request.input
    if (!streaming) streamingBlockRenderer.reset()
    const recoverySnapshot = { ...request.input.recoverySnapshot }
    const activeTranslationCacheKey = renderController.getActiveTranslationCacheKey(translationTaskKey)
    const translationRecoveryPending =
      !autoTranslationSuppressed && (recoverySnapshot.pending || activeTranslationCacheKey !== null)
    const recoveryCacheKey = recoverySnapshot.cacheKey
    const inspection = { charArg, chatId, translationRevision, renderRevision, recoveryCacheKey }
    const translationIdentity = { data, chatId, translationRevision, renderRevision, role, firstMessage }
    const identity = { ...translationIdentity, ...inspection, showTranslationSource, translated }
    let translationCacheKey =
      recoveryCacheKey ??
      activeTranslationCacheKey ??
      (valuesEqual(ordinaryTranslationCacheKey?.identity, translationIdentity) ? ordinaryTranslationCacheKey.key : null)
    let renderTranslated = translated
    const invalidated = renderController.beginRender({
      streaming,
      translationPending: translationRecoveryPending,
    })
    if (!invalidated && !retranslate && valuesEqual(completedRender?.identity, identity)) return completedRender.result
    const persistentRender =
      renderCacheKey && !retranslate && !translationRecoveryPending && !streaming
        ? getChatBodyRenderCache(
            renderCacheKey,
            data,
            getLLMTranslationCacheRevision(),
            request.allowCachedTranslationStateRestore ? undefined : translated,
          )
        : null
    function finish(result: RenderedBody, isTranslated = false) {
      if (currentRequest !== request) return result
      lastParsedTranslated = isTranslated
      completedRender = { identity: { ...identity, translated: isTranslated }, result }
      if (!persistentRender && renderCacheKey && !streaming && !translationRecoveryPending) {
        setChatBodyRenderCache(renderCacheKey, {
          sourceData: data,
          html: result.html,
          translated: isTranslated,
          translationCacheKey: translationCacheKey ?? null,
          translationCacheRevision: getLLMTranslationCacheRevision(),
        })
      }
      return result
    }
    if (persistentRender) {
      await waitForChatBodyRenderCacheCommit(persistentRender.html.length)
      return finish({ html: persistentRender.html }, persistentRender.translated)
    }
    // editDisplay can have side effects.
    let preparedOriginal: Promise<string> | undefined
    function prepare(value: string, mode: MarkdownRenderMode) {
      const original = value === data && mode !== 'back'
      if (original && preparedOriginal) return preparedOriginal
      const source = prepareMarkdownSource(
        value,
        charArg,
        mode,
        chatId,
        { firstmsg: firstMessage, chatRole: role },
        { inlineThoughts: streaming },
      )
      if (original) preparedOriginal = source
      return source
    }
    const parseMessageMarkdown = async (value: string, mode: MarkdownRenderMode) =>
      renderPreparedMarkdown(await prepare(value, mode), mode)
    const mode = 'notrim'
    let parsedOriginal: string | null = null
    try {
      if (invalidated || !valuesEqual(lastInspection, inspection)) {
        try {
          let lastOutputAutoTranslationEligible = false
          if (lastOutputAutoTranslationCandidate && !translated && !autoTranslationSuppressed) {
            parsedOriginal = await parseMessageMarkdown(data, mode)
            lastOutputAutoTranslationEligible = isRenderedTextLikelyDifferentFromUiLanguage(
              trimMarkdown(parsedOriginal),
              DBState.db.language,
            )
          }
          renderTranslated = await revenantTranslationRecovery.shouldDisplayTranslation(recoverySnapshot, {
            data,
            translated: translated || (!autoTranslationSuppressed && activeTranslationCacheKey !== null),
            streaming,
            translationCacheOnly: request.translationCacheOnly,
            autoTranslationSuppressed,
            lastOutputAutoTranslationEligible,
            parseMarkdown: parseMessageMarkdown,
          })
          // Set only once recovery resolves, so concurrent renders inspect it too.
          lastInspection = inspection
          translationCacheKey = recoverySnapshot.cacheKey
          if (!recoverySnapshot.pending && translationCacheKey) {
            ordinaryTranslationCacheKey = { identity: translationIdentity, key: translationCacheKey }
          }
        } catch (error) {
          console.error(error)
        }
      }
      if (DBState.db.translator && !streaming && (retranslate || renderTranslated)) {
        // A remounted message has no previous DOM for the loading blur.
        if (translationRecoveryPending && !untrack(() => committedRender || preview)) {
          parsedOriginal ??= await parseMessageMarkdown(data, mode)
          if (currentRequest === request && currentPromise && !preview) {
            await commitRender({ html: parsedOriginal }, currentPromise)
          }
        }
        const transResult = await renderController.renderTranslation({
          data,
          charArg,
          chatId,
          retranslate,
          translationCacheKey,
          parseMarkdown: parseMessageMarkdown,
          translationTaskKey,
          showSource: showTranslationSource,
          waitForRecovery: recoverySnapshot.pending
            ? async publish => {
                const recovered = await revenantTranslationRecovery.waitForResult(recoverySnapshot, publish)
                return recovered || translated || retranslate
              }
            : undefined,
          onPreview: DBState.db.showTranslationLoading
            ? undefined
            : html => {
                if (currentRequest === request) void replaceBody(translationPreview(html), true)
              },
        })
        if (transResult !== null) {
          if (!translationCacheKey && DBState.db.translatorType === 'llm') {
            translationCacheKey = await getMessageTranslationKey(data, parseMessageMarkdown)
          }
          await revenantTranslationRecovery.acknowledgeResolved(recoverySnapshot)
          return finish({ html: transResult }, true)
        }
      }
      if (streaming) {
        const contextKey = [chatId, translationRevision, renderRevision, role ?? '', Number(firstMessage)].join(':')
        return finish(
          await streamingBlockRenderer.render(await prepare(data, mode), contextKey, source =>
            renderPreparedMarkdown(source, mode),
          ),
        )
      }
      return finish({ html: parsedOriginal ?? (await parseMessageMarkdown(data, mode)) })
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        if (renderController.isDisposed()) return { html: data }
        return finish({ html: await parseMessageMarkdown(data, mode) })
      }
      if (tries < 3) return markParsing(request, tries + 1)
      alertError(error)
      return finish({ html: data })
    }
  }

  const checkImg = () => {
    if (!bodyRoot) return
    void resolveBareAssetImages(bodyRoot, img => {
      // The chat error handler ignores failures while this lookup runs.
      if (img.complete && img.naturalWidth === 0) replaceBrokenChatImage(img)
    })
  }
  const markParsingResult = $derived.by(() => {
    const input = renderInput()
    const previous = currentRequest?.input
    if (currentPromise && valuesEqual(previous, input)) return currentPromise
    const request: RenderRequest = {
      input,
      allowCachedTranslationStateRestore: !completedRender && (!previous || previous.translated === input.translated),
      translationCacheOnly,
    }
    currentRequest = request
    const completesStreaming = previous?.streaming && previous.chatId === input.chatId && previous.role === input.role
    const queued = input.streaming || completesStreaming
    if (!queued) markParsingQueue.clearPending()
    currentPromise = queued ? markParsingQueue.enqueue(request) : render(request)
    return currentPromise
  })
  $effect(() => {
    if (bodyRoot) return preloadInlayAssetsWhenNear(bodyRoot, adjacentSwipeMessages)
  })
  const translationLoading = $derived(
    DBState.db.showTranslationLoading && (translationPending || retranslate || (translated && !lastParsedTranslated)),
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

  function mountedHtml(html: string, appendTerminalMetadata = true) {
    return addMetadataToElement(trimMarkdown(html, true), modelShortName, appendTerminalMetadata)
  }

  async function replaceBody(result: RenderedBody, isPreview = false) {
    const previous = displayed
    const followLayout = previous === preview && !!preview
    const blocks = result.stableBlocks
    // Inserting above a kept block can move the reader.
    const changed = blocks && previous?.stableBlocks?.find((block, i) => block.key !== blocks[i]?.key)
    const preserve = blocks ? changed && blocks.some(block => block.key === changed.key) : previous
    const release = preserve && untrack(() => onBodyReplace(followLayout))
    preview = isPreview ? result : null
    if (!isPreview) committedRender = result
    await tick()
    if (!release) return
    if (followLayout) release()
    // The browser can clamp scroll in the first frame after the swap.
    else requestAnimationFrame(() => requestAnimationFrame(release))
  }

  async function commitRender(result: RenderedBody, promise: Promise<RenderedBody>) {
    // The module CSS that sizes inlays may still be loading.
    if (background?.pending && result.html.includes(INLAY_VIEWER_ID_ATTRIBUTE)) {
      while (background.pending) await background.pending
    }
    if (currentPromise !== promise || renderController.isDisposed()) return
    stopInlayPlaceholderObservation()
    await replaceBody(result)
    if (currentPromise !== promise || renderController.isDisposed()) return
    checkImg()
    if (bodyRoot) stopInlayPlaceholderObservation = resolveInlayPlaceholders(bodyRoot)
  }
  $effect(() => {
    const promise = markParsingResult
    checkImg()
    void promise.then(
      async result => {
        await commitRender(result, promise)
        if (currentPromise !== promise || renderController.isDisposed()) return
        // Match the published state so it does not trigger another parse.
        const input = currentRequest!.input
        input.translated = translated = lastParsedTranslated
        input.retranslate = retranslate = false
      },
      () => {},
    )
  })
</script>

{#if displayed}
  {#each displayed.stableBlocks ?? [] as block (block.key)}
    {@html mountedHtml(block.html, false)}
  {/each}
  {@html mountedHtml(displayed.tail ?? displayed.html)}
{/if}
