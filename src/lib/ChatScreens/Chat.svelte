<script lang="ts" module>
    import { SvelteSet } from 'svelte/reactivity'

    // Preserve per-message overrides across remounts for this session.
    const flippedTranslationSourceMessages = new SvelteSet<string>()
</script>

<script lang="ts">
    import { contextAction } from 'src/ts/gui/longtouch'
    import {
        ArrowLeftIcon,
        ArrowRightIcon,
        BotIcon,
        CopyIcon,
        LanguagesIcon,
        LinkIcon,
        SquarePenIcon,
        RefreshCcwIcon,
        TrashIcon,
        Volume2Icon,
        EyeOffIcon,
    } from '@lucide/svelte'
    import { deleteMessages, editMessageWithUndo } from 'src/ts/chatUndo'

    import { changeChatTo, foldChatToMessage } from 'src/ts/globalApi.svelte'
    import { DEFAULT_TEXT_SCREEN_COLOR } from 'src/ts/gui/textOutline'
    import { runLuaInteractionTrigger } from 'src/ts/process/scriptings'
    import { parseChatDisplayMessage, previewOutputScripts } from 'src/ts/process/scripts'
    import { runTrigger } from 'src/ts/process/triggers'
    import { commitTriggerChat } from 'src/ts/process/triggerOrigin'
    import { sayTTS } from 'src/ts/process/tts'
    import { DBState, invalidateChatMessageRender, renderRevision, triggerRuntime, uiState } from 'src/ts/stores.svelte'
    import { mdViewport } from 'src/ts/gui/breakpoints'
    import { devicePixelRatio } from 'svelte/reactivity/window'
    import { getPhysicalPixelQuantum } from 'src/ts/gui/physicalPixel'

    import { getUserIcon, getUserName, sleep } from 'src/ts/util'
    import { onMount, tick, untrack } from 'svelte'
    import { language } from '../../lang'
    import {
        alertClear,
        alertConfirm,
        alertConfirmMulti,
        alertRequestData,
        alertWait,
        notifyError,
        notifyInfo,
        type AlertAction,
    } from '../../ts/alert.svelte'
    import { ParseMarkdown } from '../../ts/parser/parser'
    import type { CbsConditions } from '../../ts/parser/cbsCore'
    import type { simpleCharacterArgument } from '../../ts/parser/types'
    import { copyLLMCache, getLLMCache, setLLMCache } from '../../ts/translator/translationCache'
    import { getTranslationSourceKey, stripTranslationPlaceholders } from '../../ts/translator/translationMask'
    import {
        getCurrentCharacter,
        getCurrentChat,
        getStickyChatToolbarVariant,
        type Chat,
        type MessageGenerationInfo,
    } from '../../ts/storage/database.svelte'
    import Textarea from '../UI/components/Textarea.svelte'
    import ChatBody from './ChatBody.svelte'
    import { isMobile } from 'src/ts/platform'
    import PopupButton from '../UI/PopupButton.svelte'
    import {
        createRevenantChatTranslationRecovery,
        type RevenantChatTranslationRecoveryContext,
        type RevenantChatTranslationRecoveryScope,
    } from 'src/ts/process/revenant/recovery'
    import { resolveRequestDiagnosticContext } from 'src/ts/requestDiagnostics'
    import type { RevenantChatMessageTranslationTarget } from 'src/ts/process/revenant'
    import IconButton, { iconButtonEdgeInset, iconButtonSizeValues } from '../UI/components/IconButton.svelte'
    import IconButtonGroup from '../UI/components/IconButtonGroup.svelte'
    import { copyChatMessage } from 'src/ts/clipboard/chatClipboard'
    import { hasSharedTranslationTask, subscribeTranslationResume } from './chatBodyRenderController.svelte'
    import type { ChatScrollController } from './chatScroll'
    import ChatAdaptiveAction from './ChatAdaptiveAction.svelte'
    import AvatarFallback from '../UI/AvatarFallback.svelte'
    import ChatMessageMenu from './ChatMessageMenu.svelte'
    import CustomChatLayout from './CustomChatLayout.svelte'
    import { chatWidthClass, formatChatTime, trackFloatingToolbar } from './chatLayout'
    import { canonicalizeInlayTokens } from 'src/ts/util/inlayTokens'

    type OriginalEditor = { kind: 'original'; text: string; key: string | null; keepTranslation: boolean }
    type MessageEditor = OriginalEditor | { kind: 'translation'; text: string; key: string }
    let editor = $state<MessageEditor | null>(null)
    let retranslate = $state(false)
    let translationRevision = $state(0)
    let bodyRoot: HTMLElement | null = $state(null)
    let partialEditRoot: HTMLDivElement | null = $state(null)
    const chatToolbarRowHeight = `${iconButtonSizeValues.lg.cell}px`
    const stickyChatToolbarVariant = $derived(getStickyChatToolbarVariant(DBState.db.theme))
    const generationInfoAlignsLeft = $derived(DBState.db.theme === '')
    const floatingToolbarBackground = $derived(
        DBState.db.theme === 'waifu'
            ? `${DBState.db.textScreenColor ?? DEFAULT_TEXT_SCREEN_COLOR}80`
            : 'color-mix(in srgb, var(--risu-theme-lightbg) 72%, transparent)',
    )
    let activeTranslationTasks = $state(0)
    let cancelTranslationRequest: (() => void) | null = $state(null)
    let autoTranslationSuppressed = $state(false)
    let translationCacheOnly = $state(false)
    let messageEditTextAreaStyle = $derived(
        `font-size:${0.875 * (DBState.db.zoomsize / 100)}rem;line-height:${(DBState.db.lineHeight ?? 1.25) * (DBState.db.zoomsize / 100)}rem`,
    )
    const translationDisabledClasses = 'disabled:opacity-50 disabled:cursor-not-allowed'
    interface Props {
        message?: string
        name?: string
        largePortrait?: boolean
        img?: string | Promise<string>
        idx?: number
        messageGenerationInfo?: MessageGenerationInfo | null
        rerollIcon?: boolean
        role?: string
        totalLength?: number
        onReroll?: () => void
        onNextSwipe?: () => void
        unReroll?: () => void
        onDeleteSwipe?: () => void
        character?: simpleCharacterArgument | string | null
        firstMessage?: boolean
        altGreeting?: boolean
        currentPage?: number
        totalPages?: number
        swipeNavigationOnly?: boolean
        isStreamingDisplay?: boolean
        generationOwned?: boolean
        hideSender?: boolean
        isComment?: boolean
        disabled?: boolean | 'allBefore'
        renderCacheKey?: string
        translationRecoveryContext?: RevenantChatTranslationRecoveryContext
        translationRecoveryScope?: RevenantChatTranslationRecoveryScope | null
        translationRecoveryTarget?: RevenantChatMessageTranslationTarget | null
        getScrollController?: () => ChatScrollController | null
        adjacentSwipeMessages?: readonly string[]
        isImageGeneration?: boolean
        isLastMessage?: boolean
    }

    let {
        message = '',
        name = '',
        largePortrait = false,
        img = '',
        idx = -1,
        rerollIcon = false,
        messageGenerationInfo = null,
        role = null,
        totalLength = 0,
        onReroll = () => {},
        onNextSwipe = () => {},
        unReroll = () => {},
        onDeleteSwipe = () => {},
        character = null,
        firstMessage = false,
        altGreeting = false,
        currentPage = 1,
        totalPages = 1,
        swipeNavigationOnly = false,
        isStreamingDisplay = false,
        generationOwned = false,
        hideSender = false,
        isComment = false,
        disabled = false,
        renderCacheKey = '',
        translationRecoveryContext,
        translationRecoveryScope,
        translationRecoveryTarget,
        getScrollController = () => null,
        adjacentSwipeMessages = [],
        isImageGeneration = false,
        isLastMessage = false,
    }: Props = $props()

    const selectedMessage = $derived(getCurrentChat()?.message?.[idx])

    let addingAsset = $state(false)
    let msgDisplay = $state('')
    let translated = $state(false)
    const lastOutputAutoTranslationCandidate = $derived(
        DBState.db.autoTranslate === true &&
            DBState.db.autoTranslateLastOutputOnly === true &&
            !isStreamingDisplay &&
            role === 'char' &&
            isLastMessage,
    )
    const showFloatingToolbarDetails = $derived(
        Boolean(
            (messageGenerationInfo && DBState.db.requestInfoInsideChat) ||
            (DBState.db.translatorType === 'llm' &&
                ((editor?.kind === 'original' && editor.key !== null) || translated)),
        ),
    )
    const translationSwipeId = $derived(translationRecoveryTarget?.swipeId ?? (firstMessage ? currentPage - 1 : 0))
    const translationTaskKey = $derived(renderCacheKey ? JSON.stringify([renderCacheKey, translationSwipeId]) : '')
    const translationSourceIdentity = $derived(
        JSON.stringify([renderCacheKey, translationRecoveryTarget?.messageChatId ?? null, translationSwipeId]),
    )
    const translationSourceAvailable = $derived(
        DBState.db.translatorType === 'llm' && DBState.db.translateBeforeHTMLFormatting,
    )
    const translationSourceScoped = $derived(
        translationSourceAvailable && flippedTranslationSourceMessages.has(translationSourceIdentity),
    )
    const showTranslationSource = $derived(
        translationSourceAvailable && (DBState.db.showTranslationWithSource === true) !== translationSourceScoped,
    )
    let previousTranslationSource: {
        identity: string
        message: string
        streaming: boolean
    } | null = null
    let preservedTranslationMessage: string | null = null
    const sharedTranslationPending = $derived(hasSharedTranslationTask(translationTaskKey))

    async function removeMessage() {
        if (generationOwned) return
        const character = getCurrentCharacter()
        const chat = getCurrentChat()
        const targetMessage = chat?.message[idx]
        if (!targetMessage) return
        const cascadeCount = chat.message.length - idx

        const actions: (AlertAction & { id: 'swipe' | 'message' | 'cascade' })[] = []
        if (totalPages > 1) {
            actions.push({
                id: 'swipe',
                label: language.deleteRerollMessage,
                variant: 'destructive',
            })
        }
        actions.push({
            id: 'message',
            label: language.deleteMessageOnly,
            variant: 'destructive',
        })
        if (cascadeCount > 1) {
            actions.push({
                id: 'cascade',
                label: language.deleteMessageAndAfter.replace('{}', cascadeCount.toString()),
                variant: 'destructive',
            })
        }
        const selectedAction = actions[await alertConfirmMulti(language.deleteMessageConfirm, actions)]
        if (!selectedAction) return
        if (
            DBState.db.confirmMessageDelete &&
            !(await alertConfirm(language.confirmMessageDeletion(selectedAction.label)))
        ) {
            return
        }
        const currentCharacter = getCurrentCharacter()
        const currentChat = getCurrentChat()
        if (
            generationOwned ||
            currentCharacter?.chaId !== character.chaId ||
            currentChat?.id !== chat.id ||
            currentChat.message[idx] !== targetMessage
        )
            return
        const action = selectedAction.id
        if (action === 'swipe') {
            // Reuse swipe navigation so auto translation checks the replacement response.
            changeSwipe(onDeleteSwipe)
            return
        }
        const removesTail = action === 'cascade' || idx === currentChat.message.length - 1
        // This component unmounts with its message, so take the controller first.
        const scrollController = removesTail ? getScrollController() : null
        try {
            deleteMessages(
                currentCharacter,
                currentChat,
                idx,
                action === 'cascade' ? currentChat.message.length - idx : 1,
            )
        } catch (error) {
            notifyError(error)
            return
        }
        if (scrollController) {
            // Loading older messages above the reader's position would strand them mid-room.
            await tick()
            scrollController.scrollToEdge('bottom', 'instant')
        }
    }

    async function preserveMessagePosition(update: () => void | Promise<void>) {
        const release = partialEditRoot
            ? getScrollController()?.preserveElementPosition(partialEditRoot, { followLayout: true })
            : undefined
        try {
            await update()
            await tick()
        } finally {
            release?.()
        }
    }

    function preserveVisibleMessage(followLayout: boolean) {
        return partialEditRoot
            ? (getScrollController()?.preserveVisibleElement(partialEditRoot, { followLayout }) ?? null)
            : null
    }

    async function enterEditMode() {
        const draft = $state<OriginalEditor>({ kind: 'original', text: message, key: null, keepTranslation: false })
        await preserveMessagePosition(() => {
            editor = draft
        })
        if (DBState.db.translatorType !== 'llm') return
        const { key, data } = await readTranslation()
        if (data !== null) {
            draft.key = key
            draft.keepTranslation = true
        }
    }

    async function commitOriginalEdit(data: string, linkTranslation?: (display: string) => Promise<boolean>) {
        // Resolve the message before a cache write can outlive this room or swipe.
        const character = getCurrentCharacter()
        const chat = getCurrentChat()
        const target = chat?.message[idx]
        if (!target) return
        const before = target.data
        const next = canonicalizeInlayTokens(data)
        const display = getDisplayMessage(next)
        const linked = linkTranslation && (await linkTranslation(display))
        if (target.data !== before || chat.message[idx] !== target) return
        await preserveMessagePosition(() => {
            editMessageWithUndo(character, chat, target, next)
            if (getCurrentChat() !== chat) return
            if (linked) preservedTranslationMessage = next
            if (editor?.kind === 'original') editor = null
            msgDisplay = display
        })
    }

    function saveOriginalEdit() {
        if (editor?.kind !== 'original') return
        const { text, key, keepTranslation } = editor
        return commitOriginalEdit(
            text,
            keepTranslation && key
                ? async display => copyLLMCache(key, await getTranslationCacheKey(display))
                : undefined,
        )
    }

    async function readTranslation() {
        const key = await getTranslationCacheKey()
        return { key, data: await getLLMCache(key) }
    }

    async function getTranslationPartialEditContext() {
        if (!translated || DBState.db.translatorType !== 'llm') return null
        const { key, data } = await readTranslation()
        return data === null ? null : { key, data }
    }

    function handlePartialEditTranslationContext(event: Event) {
        const detail = (
            event as CustomEvent<{
                respond: (context: Promise<{ key: string; data: string } | null>) => void
            }>
        ).detail
        detail.respond(getTranslationPartialEditContext())
    }

    async function handlePartialEditTranslationSave(event: Event) {
        const { key, data } = (event as CustomEvent<{ key: string; data: string }>).detail
        await setLLMCache(key, data, { undo: true })
        await preserveMessagePosition(() => {
            if (editor?.kind === 'translation' && editor.key === key) editor.text = data
        })
    }

    function handlePartialEditOriginalSave(event: Event) {
        event.preventDefault()
        const { data, translation } = (
            event as CustomEvent<{
                data: string
                translation?: { key: string; data: string }
            }>
        ).detail
        if (DBState.db.translatorType !== 'llm') return commitOriginalEdit(data)
        return commitOriginalEdit(data, async display => {
            const [oldKey, newKey] = await Promise.all([getTranslationCacheKey(), getTranslationCacheKey(display)])
            if (!translation && newKey === oldKey) return false
            const value = translation?.data ?? (await getLLMCache(oldKey))
            if (value === null) return false
            // Keep the old key for undo. Overwriting a different translation needs its own undo.
            const replaced = newKey !== oldKey ? await getLLMCache(newKey) : null
            await setLLMCache(newKey, value, { undo: newKey === oldKey || (replaced !== null && replaced !== value) })
            return newKey !== oldKey
        })
    }

    function getCbsCondition(): CbsConditions {
        return {
            firstmsg: firstMessage,
            chatRole: selectedMessage?.role ?? role ?? null,
        }
    }

    async function getTranslationCacheKey(source = msgDisplay): Promise<string> {
        return getTranslationSourceKey(
            DBState.db.translateBeforeHTMLFormatting
                ? source
                : await ParseMarkdown(source, character, 'pretranslate', idx, getCbsCondition()),
        )
    }

    function getTranslationTarget(): RevenantChatMessageTranslationTarget | null {
        if (translationRecoveryTarget !== undefined) {
            return translationRecoveryTarget
        }
        if (idx < 0) return null
        const message = selectedMessage
        if (!message) return null
        return {
            kind: 'chat-message',
            messageChatId: message.chatId ?? null,
            messageIndex: idx,
            swipeId: message.swipeId ?? 0,
        }
    }

    const revenantTranslationRecovery = createRevenantChatTranslationRecovery({
        getTarget: getTranslationTarget,
        getScope: () => translationRecoveryScope,
        translationCache: {
            get: getLLMCache,
            store: setLLMCache,
        },
        getContext: () => translationRecoveryContext,
    })
    const revenantTranslationRecoverySnapshot = $derived.by(() => revenantTranslationRecovery.capture())
    const translationPending = $derived(
        (DBState.db.translatorType === 'llm'
            ? sharedTranslationPending && !autoTranslationSuppressed
            : activeTranslationTasks > 0) ||
            (revenantTranslationRecoverySnapshot.pending && !autoTranslationSuppressed),
    )
    const revenantTranslationInspectionReady = $derived(revenantTranslationRecovery.inspectionReady)

    async function loadTranslationForEdit() {
        const { key, data } = await readTranslation()
        await preserveMessagePosition(() => {
            editor = { kind: 'translation', key, text: data ?? '' }
        })
    }

    async function closeEditor() {
        await preserveMessagePosition(() => {
            editor = null
        })
    }

    async function saveTranslationEdit() {
        if (editor?.kind !== 'translation') return
        await setLLMCache(editor.key, editor.text, { undo: true })
        await closeEditor()
    }

    const translationBusy = $derived(translationPending || retranslate)
    const translationControlBusy = $derived(translationBusy || !revenantTranslationInspectionReady)

    const currentTextEditActive = $derived(editor !== null)
    const controlDisabled = $derived.by(() => ({
        translationToggle:
            generationOwned || currentTextEditActive || (translationControlBusy && cancelTranslationRequest === null),
        translationAction: generationOwned || currentTextEditActive || translationControlBusy,
        edit:
            generationOwned ||
            translationBusy ||
            (translated && DBState.db.translatorType === 'llm' && !revenantTranslationInspectionReady),
        messageChange: generationOwned || currentTextEditActive || translationBusy,
    }))

    function updateTranslationTasks(delta: 1 | -1) {
        activeTranslationTasks = Math.max(0, activeTranslationTasks + delta)
    }

    async function reconcileCompletedTranslation(taskKeys: ReadonlySet<string>) {
        if (
            document.visibilityState === 'hidden' ||
            DBState.db.translatorType !== 'llm' ||
            !translated ||
            !taskKeys.has(translationTaskKey)
        )
            return

        const sourceIdentity = translationSourceIdentity
        const { data: cached } = await readTranslation()
        if (sourceIdentity !== translationSourceIdentity || hasSharedTranslationTask(translationTaskKey)) return

        if (cached === null && revenantTranslationRecoverySnapshot.pending) return

        // Mobile suspension can delay DOM updates after cache writes.
        activeTranslationTasks = 0
        cancelTranslationRequest = null
        retranslate = false
        if (cached === null) translated = false
        translationRevision += 1
    }

    function toggleTranslation() {
        if (!translationControlBusy) translated = !translated
    }

    function resetTranslationState() {
        translated = false
        retranslate = false
        translationCacheOnly = false
    }

    $effect.pre(() => {
        const nextSource = {
            identity: translationSourceIdentity,
            message,
            streaming: isStreamingDisplay,
        }
        const previousSource = previousTranslationSource
        previousTranslationSource = nextSource
        if (previousSource === null) {
            return
        }
        const identityChanged = previousSource.identity !== nextSource.identity
        const settledMessageChanged =
            !previousSource.streaming && !nextSource.streaming && previousSource.message !== nextSource.message
        if (!identityChanged && !settledMessageChanged) return
        const preserveTranslation =
            !identityChanged &&
            settledMessageChanged &&
            (preservedTranslationMessage === nextSource.message || (translationCacheOnly && translated))
        preservedTranslationMessage = null
        if (preserveTranslation) {
            retranslate = false
            translationRevision += 1
            return
        }
        autoTranslationSuppressed = false
        cancelTranslationRequest?.()
        resetTranslationState()
        translationRevision += 1
    })

    async function handleTranslationButton() {
        if (currentTextEditActive) return
        await preserveMessagePosition(() => {
            if (translationBusy) {
                autoTranslationSuppressed = true
                cancelTranslationRequest?.()
                resetTranslationState()
                return
            }
            autoTranslationSuppressed = translated
            toggleTranslation()
        })
    }

    async function toggleScopedTranslationSource(event: MouseEvent) {
        if (!translationSourceAvailable) return
        event.preventDefault()
        if (controlDisabled.translationToggle) return
        const identity = translationSourceIdentity
        await preserveMessagePosition(() => {
            if (!flippedTranslationSourceMessages.delete(identity)) flippedTranslationSourceMessages.add(identity)
            if (!translated && !translationBusy) {
                autoTranslationSuppressed = false
                toggleTranslation()
            }
        })
    }

    async function requestRetranslation() {
        if (controlDisabled.translationAction) return
        await preserveMessagePosition(() => {
            retranslate = true
        })
    }

    async function changeSwipe(change: () => void) {
        if (controlDisabled.messageChange) return
        await preserveMessagePosition(change)
    }

    async function confirmReroll() {
        if (!DBState.db.confirmReroll || (await alertConfirm(language.rerollConfirm))) onReroll()
    }

    function navigateSwipe(direction: -1 | 1) {
        if (altGreeting) return changeSwipe(direction === -1 ? unReroll : onReroll)
        if (totalPages > 1) return changeSwipe(direction === -1 ? unReroll : onNextSwipe)
        if (!swipeNavigationOnly) return confirmReroll()
    }

    async function toggleCurrentTextEdit() {
        if (translationBusy) return
        if (editor?.kind === 'translation') {
            await saveTranslationEdit()
            return
        }
        if (editor) {
            await saveOriginalEdit()
            return
        }
        if (translated && DBState.db.translatorType === 'llm') {
            if (translationControlBusy) return
            await loadTranslationForEdit()
            return
        }
        await enterEditMode()
    }

    async function editOppositeText(event: MouseEvent) {
        if (DBState.db.translatorType !== 'llm') return
        event.preventDefault()
        if (translationBusy) return
        if (currentTextEditActive) {
            await toggleCurrentTextEdit()
            return
        }
        if (translated) {
            await enterEditMode()
            return
        }
        await loadTranslationForEdit()
    }

    function getDisplayMessage(message: string) {
        return parseChatDisplayMessage(message, { name, chatID: idx, cbsConditions: getCbsCondition() })
    }

    async function copyMessage() {
        const text = msgDisplay
        let loading = false
        try {
            await copyChatMessage(text, async () => {
                loading = true
                alertWait(language.loading)
                const isUserMessage = role === 'user'
                const sender = getCurrentCharacter()
                return {
                    isUserMessage,
                    displayName: isUserMessage ? getUserName() : name,
                    icon: isUserMessage ? getUserIcon() : sender?.image,
                    model: messageGenerationInfo?.model,
                    html: await ParseMarkdown(text, sender, 'normal', idx, getCbsCondition()),
                }
            })
            notifyInfo(language.copied)
        } catch (error) {
            notifyError(error)
        } finally {
            if (loading) alertClear()
        }
    }

    const blankMessage = $derived(
        isComment ||
            (idx === -1 && !altGreeting && (message === '{{none}}' || message === '{{blank}}' || message === '')),
    )
    const isBranchedFromComment = $derived(
        Boolean(isComment && message?.startsWith('{{specialcomment::branchedfrom::')),
    )
    let outputPreviewRun = 0
    $effect.pre(() => {
        // Script-driven display reloads can change the result without changing the source message.
        void renderRevision.display
        const run = ++outputPreviewRun
        if (!isStreamingDisplay) {
            msgDisplay = getDisplayMessage(message)
            return
        }
        // The server runs editoutput on the raw text before display CBS; mirror that order.
        const source = message
        untrack(() => previewOutputScripts(character, source, idx, getCbsCondition()))
            .catch(error => {
                console.error(error)
                return source
            })
            .then(preview => {
                if (run === outputPreviewRun) msgDisplay = getDisplayMessage(preview)
            })
    })

    onMount(() =>
        subscribeTranslationResume(taskKeys => {
            void reconcileCompletedTranslation(taskKeys).catch(error => {
                console.error('[Translation] Failed to reconcile resumed message:', error)
            })
        }),
    )

    $effect(() => {
        const root = partialEditRoot
        if (!root || (!DBState.db.enableBlockPartialEdit && !DBState.db.enableDragPartialEdit)) return
        root.addEventListener('risu-partial-edit-translation-context', handlePartialEditTranslationContext)
        root.addEventListener('risu-partial-edit-translation-save', handlePartialEditTranslationSave)
        root.addEventListener('risu-partial-edit-original-save', handlePartialEditOriginalSave)
        return () => {
            root.removeEventListener('risu-partial-edit-translation-context', handlePartialEditTranslationContext)
            root.removeEventListener('risu-partial-edit-translation-save', handlePartialEditTranslationSave)
            root.removeEventListener('risu-partial-edit-original-save', handlePartialEditOriginalSave)
        }
    })

    async function applyInteraction(
        characterId: string,
        chatId: string,
        run: () => Promise<{ chat: Chat; chatSaved?: boolean } | null | undefined>,
    ) {
        translationCacheOnly = translated
        // Capture the source key before the trigger can change the message.
        const sourceKey =
            translated && DBState.db.translatorType === 'llm' ? getTranslationCacheKey().catch(() => null) : null
        try {
            const result = await run()
            if (result && (result.chatSaved || (await commitTriggerChat({ characterId, chatId }, result.chat)))) {
                invalidateChatMessageRender(idx)
            }
            // Wait for the new message to render before leaving cache-only mode.
            await tick()
            const resolvedSourceKey = await sourceKey
            if (resolvedSourceKey) await keepTranslationLinkAcrossUntranslatableEdit(resolvedSourceKey)
        } finally {
            translationCacheOnly = false
        }
    }

    async function keepTranslationLinkAcrossUntranslatableEdit(sourceKey: string) {
        const targetKey = await getTranslationCacheKey()
        if (
            targetKey === sourceKey ||
            stripTranslationPlaceholders(targetKey) !== stripTranslationPlaceholders(sourceKey) ||
            !(await copyLLMCache(sourceKey, targetKey))
        )
            return
        translated = true
        translationRevision += 1
        await tick()
    }

    async function handleFormSubmitWithin(event: SubmitEvent) {
        const form = event.target
        if (!(form instanceof HTMLFormElement)) return
        const method = event.submitter?.getAttribute('formmethod') ?? form.method
        if (method.toLowerCase() !== 'dialog') event.preventDefault()
        const key = form.getAttribute('risu-form')
        const character = getCurrentCharacter()
        const chat = getCurrentChat()
        if (!key || !character?.chaId || !chat?.id) return

        const data: Record<string, FormDataEntryValue | FormDataEntryValue[]> = Object.create(null)
        for (const [name, value] of new FormData(form, event.submitter)) {
            if (Object.hasOwn(data, name)) {
                const previous = data[name]
                if (Array.isArray(previous)) previous.push(value)
                else data[name] = [previous, value]
            } else data[name] = value
        }
        await applyInteraction(character.chaId, chat.id, () =>
            runLuaInteractionTrigger('form', character, key, chat, { data }),
        )
    }

    async function handleButtonTriggerWithin(event: UIEvent) {
        const currentChar = getCurrentCharacter()
        if (!currentChar) {
            return
        }
        const characterId = currentChar.chaId
        const currentChat = getCurrentChat()
        const roomId = currentChat?.id
        if (!characterId || !roomId) return

        const target = event.target as HTMLElement
        const origin = target.closest('[risu-trigger], [risu-btn]')
        if (!origin) {
            return
        }

        const triggerName = origin.getAttribute('risu-trigger')
        const triggerId = origin.getAttribute('risu-id')
        const btnEvent = origin.getAttribute('risu-btn')
        if (!triggerName && !btnEvent) return

        await applyInteraction(characterId, roomId, () =>
            triggerName
                ? runTrigger(currentChar, 'manual', {
                      chat: currentChat,
                      manualName: triggerName,
                      triggerId: triggerId || undefined,
                  })
                : runLuaInteractionTrigger('button', currentChar, btnEvent, currentChat),
        )

        if (triggerName && triggerId) {
            setTimeout(() => {
                triggerRuntime.currentTriggerId = null
            }, 100) // Small delay to allow display mode to complete
        }
    }
</script>

{#snippet genInfo()}
    <IconButtonGroup
        size="lg"
        className={`chat-generation-info gap-1 ${generationInfoAlignsLeft ? 'justify-start' : 'chat-width w-full justify-end'}`}
        style="min-height:var(--icon-cell-size)"
    >
        {#if messageGenerationInfo && DBState.db.requestInfoInsideChat}
            {const diagnosticGenerationInfo = $derived(
                selectedMessage
                    ? resolveRequestDiagnosticContext(selectedMessage, messageGenerationInfo).generationInfo
                    : messageGenerationInfo,
            )}
            {const modelLabel = $derived(diagnosticGenerationInfo?.model || language.requestDiagnostics.unavailable)}
            <IconButton
                expanded
                className={`text-sm ${generationInfoAlignsLeft ? '' : 'order-last'}`}
                aria-label={modelLabel}
                onclick={() => {
                    alertRequestData({
                        genInfo: diagnosticGenerationInfo ?? {},
                        idx: idx,
                    })
                }}
            >
                <BotIcon />
                <span class="chat-toolbar-label max-w-[288px] truncate">
                    {modelLabel}
                </span>
            </IconButton>
        {/if}
        {#if DBState.db.translatorType === 'llm'}
            {#if editor?.kind === 'original' && editor.key !== null}
                <IconButton
                    expanded
                    className="button-icon-keep-translation text-sm"
                    active={editor.keepTranslation}
                    activeColor="primary"
                    disabled={generationOwned || translationBusy}
                    aria-label={language.keepTranslation}
                    onclick={() => {
                        if (editor?.kind === 'original') editor.keepTranslation = !editor.keepTranslation
                    }}
                >
                    <LinkIcon />
                    <span class="chat-toolbar-label">{language.keepTranslation}</span>
                </IconButton>
            {:else if translated}
                <IconButton
                    expanded
                    className="text-sm"
                    disabled={controlDisabled.translationAction}
                    aria-label={language.retranslate}
                    onclick={requestRetranslation}
                >
                    <RefreshCcwIcon />
                    <span class="chat-toolbar-label">{language.retranslate}</span>
                </IconButton>
            {/if}
        {/if}
    </IconButtonGroup>
{/snippet}

{#snippet floatingChatToolbar()}
    <div class="chat-toolbar-sticky-layer chat-toolbar-floating-layer" {@attach trackFloatingToolbar}>
        <div
            class="chat-toolbar-floating-card chat-toolbar-row"
            style:--chat-toolbar-floating-bg={floatingToolbarBackground}
        >
            <div class="chat-message-actions chat-toolbar-actions">
                {@render iconButtons()}
            </div>
            {#if showFloatingToolbarDetails}
                <div class="chat-toolbar-generation-info">
                    {@render genInfo()}
                </div>
            {/if}
        </div>
    </div>
{/snippet}

{#snippet stickyChatFooter()}
    <div
        class="chat-toolbar-sticky-layer chat-toolbar-sticky-footer-layer"
        class:chat-toolbar-above-fixed-composer={DBState.db.fixedChatTextarea}
        class:chat-toolbar-stable-origin={// Bottom anchoring keeps the mobile footer aligned as the browser toolbar moves.
        !isMobile}
    >
        <div class="chat-toolbar-sticky-footer md:rounded-b-lg">
            <div class="chat-toolbar-sticky-footer-content chat-toolbar-row chat-toolbar-container">
                <div class="chat-toolbar-generation-info">
                    {@render genInfo()}
                </div>
                <div class="chat-message-actions chat-toolbar-actions">
                    {@render iconButtons()}
                </div>
            </div>
        </div>
    </div>
{/snippet}

{#snippet textBox()}
    {#if editor}
        <Textarea
            bind:value={editor.text}
            commitMode="input"
            autoResize
            actionBar={false}
            fullwidth
            padding={false}
            contentClassName="p-2 message-edit-area"
            style={messageEditTextAreaStyle}
            onLongPress={() => (editor?.kind === 'translation' ? saveTranslationEdit() : closeEditor())}
        />
    {/if}
    {#if isComment}
        <div
            hidden={currentTextEditActive}
            class={{
                'flex justify-center text-subtext italic': true,
                'branched-from-comment-text': isBranchedFromComment,
                'min-w-0 text-sm leading-5': isBranchedFromComment,
                'w-full mb-12': !isBranchedFromComment,
            }}
        >
            {#if msgDisplay.startsWith('{{specialcomment')}
                {const parts = $derived(msgDisplay.split('::'))}
                {const type = $derived(parts[1])}

                {#if type === 'branchedfrom'}
                    <button
                        class="min-w-0 text-center text-primary hover:underline"
                        onclick={() => {
                            changeChatTo(parts[2] ?? '')
                            foldChatToMessage(parts[4])
                        }}
                    >
                        {language.branchedText.replace('{}', parts[3] ?? '')}
                    </button>
                {/if}
            {:else}
                {msgDisplay}
            {/if}
        </div>
    {:else if blankMessage}
        <div hidden={currentTextEditActive} class="w-full flex justify-center text-subtext italic mb-12">
            {language.noMessage}
        </div>
    {:else}
        {const chatReloadPointer = $derived(
            // Preserve ChatBody during streaming to keep the reader's scroll anchor.
            `${renderRevision.display}|${isStreamingDisplay ? 0 : (renderRevision.messages[idx] ?? 0)}`,
        )}
        {const totalLengthPointer = $derived(firstMessage || idx > totalLength - 6 ? totalLength : 0)}
        <!-- Keep ChatBody mounted so leaving the editor restores the rendered message immediately. -->
        <span
            class="text chat-width chattext prose minw-0"
            hidden={currentTextEditActive}
            bind:this={bodyRoot}
            onclick={() => {
                if (DBState.db.clickToEdit && idx >= 0 && !controlDisabled.messageChange) return enterEditMode()
            }}
            style:font-size="{0.875 * (DBState.db.zoomsize / 100)}rem"
            style:line-height="{(DBState.db.lineHeight ?? 1.25) * (DBState.db.zoomsize / 100)}rem"
        >
            <ChatBody
                {character}
                {firstMessage}
                {idx}
                {msgDisplay}
                {bodyRoot}
                {translationRevision}
                {isStreamingDisplay}
                {translationTaskKey}
                renderRevision={`${totalLengthPointer}|${chatReloadPointer}`}
                renderCacheKey={renderCacheKey
                    ? `${renderCacheKey}|${totalLengthPointer}|${chatReloadPointer}${showTranslationSource ? '|source' : ''}`
                    : ''}
                {revenantTranslationRecovery}
                {revenantTranslationRecoverySnapshot}
                {translationPending}
                {autoTranslationSuppressed}
                {translationCacheOnly}
                {lastOutputAutoTranslationCandidate}
                {showTranslationSource}
                {adjacentSwipeMessages}
                modelShortName={messageGenerationInfo?.model ?? ''}
                role={role ?? null}
                onTranslationTaskChange={updateTranslationTasks}
                onTranslationCancelAvailabilityChange={cancel => (cancelTranslationRequest = cancel)}
                onBodyReplace={preserveVisibleMessage}
                bind:translated
                bind:retranslate
            />
        </span>
    {/if}
{/snippet}

{#snippet branchedFromCommentRow()}
    <div
        class="branched-from-comment-row grid w-full min-w-0 grid-cols-[2.5rem_minmax(0,1fr)_2.5rem] items-center py-1"
    >
        <span aria-hidden="true"></span>
        <div class="min-w-0">
            {@render textBox()}
        </div>
        <div class="flex justify-center">
            {@render iconButtons(true)}
        </div>
    </div>
{/snippet}

{#snippet iconButtons(compactComment = false)}
    <div class="flex items-center justify-end text-subtext" class:grow={!compactComment}>
        {#if isComment}
            <IconButton
                size={compactComment ? 'default' : 'lg'}
                tone="destructive"
                className="button-icon-remove"
                onclick={removeMessage}
            >
                <TrashIcon />
            </IconButton>
        {:else}
            <IconButtonGroup size="lg" className="ml-2 justify-end">
                {const desktop = $derived(mdViewport.current)}
                {const hasMenu = $derived(idx >= 0 && !!getCurrentCharacter())}
                {#if desktop}{@render ttsButton(false)}{/if}
                {@render translationButton()}
                {#if desktop || !hasMenu}
                    {@render copyButton(false)}
                    {#if !desktop}{@render ttsButton(false)}{/if}
                    {@render deleteButton(false)}
                {/if}
                {#if hasMenu}
                    <PopupButton>
                        {#if !desktop}
                            {@render copyButton(true)}
                            {@render ttsButton(true)}
                            {@render deleteButton(true)}
                        {/if}
                        <ChatMessageMenu
                            {idx}
                            {name}
                            {disabled}
                            {generationOwned}
                            {isImageGeneration}
                            bind:addingAsset
                        />
                    </PopupButton>
                {/if}
                {#if firstMessage}
                    <IconButton
                        className={disabled === true ? 'text-danger' : ''}
                        onclick={async () => {
                            await sleep(1)
                            const chat = getCurrentChat()
                            if (chat.firstMessageDisabled) {
                                chat.firstMessageDisabled = false
                            } else if (await alertConfirm(language.disableFirstMessageConfirm)) {
                                chat.firstMessageDisabled = true
                            }
                        }}
                    >
                        <EyeOffIcon />
                    </IconButton>
                {/if}
                <IconButtonGroup size="lg" className={translationBusy ? 'opacity-50' : ''}>
                    {@render rerolls()}
                </IconButtonGroup>
            </IconButtonGroup>
        {/if}
    </div>
{/snippet}

{#snippet copyButton(showNames: boolean)}
    {#if !blankMessage}
        <ChatAdaptiveAction menu={showNames} className="button-icon-copy" onclick={copyMessage}>
            <CopyIcon />
            {#if showNames}
                <span>{language.copy}</span>
            {/if}
        </ChatAdaptiveAction>
    {/if}
{/snippet}

{#snippet ttsButton(showNames: boolean)}
    {#if idx > -1 && DBState.db.ttsEnabled && getCurrentCharacter()?.ttsPresetId}
        <ChatAdaptiveAction
            menu={showNames}
            className="button-icon-tts"
            onclick={() => {
                return sayTTS(null, message)
            }}
        >
            <Volume2Icon />
            {#if showNames}
                <span>TTS</span>
            {/if}
        </ChatAdaptiveAction>
    {/if}
{/snippet}

{#snippet deleteButton(showNames: boolean)}
    {#if idx > -1}
        <ChatAdaptiveAction
            menu={showNames}
            tone="destructive"
            className="button-icon-remove"
            disabled={generationOwned}
            onclick={removeMessage}
        >
            <TrashIcon />

            {#if showNames}
                <span>{language.delete}</span>
            {/if}
        </ChatAdaptiveAction>
    {/if}
{/snippet}

{#snippet translationButton()}
    {#if DBState.db.translator !== '' && !blankMessage}
        <IconButton
            size="lg"
            active={translated}
            activeColor={translationSourceScoped ? 'scoped' : 'primary'}
            tone={cancelTranslationRequest ? 'destructive' : 'default'}
            className={'button-icon-translate ' +
                translationDisabledClasses +
                (translationPending ? ' translating' : '')}
            disabled={controlDisabled.translationToggle}
            aria-label={cancelTranslationRequest ? language.cancel : language.translate}
            onclick={handleTranslationButton}
            {@attach contextAction(toggleScopedTranslationSource)}
        >
            <LanguagesIcon />
        </IconButton>
    {/if}
    {#if idx > -1}
        <IconButton
            size="lg"
            active={currentTextEditActive}
            activeColor="primary"
            className={'button-icon-edit ' + translationDisabledClasses}
            disabled={controlDisabled.edit}
            aria-label={translated && DBState.db.translatorType === 'llm' ? language.editTranslation : language.edit}
            onclick={toggleCurrentTextEdit}
            {@attach contextAction(editOppositeText)}
        >
            <SquarePenIcon />
        </IconButton>
    {/if}
{/snippet}

{#snippet rerolls()}
    {#if (rerollIcon || altGreeting) && role !== 'user'}
        <fieldset class="contents" disabled={controlDisabled.messageChange}>
            <IconButton size="lg" className="button-icon-unreroll" onclick={() => navigateSwipe(-1)}>
                <ArrowLeftIcon />
            </IconButton>
            <span class="flex items-center text-xs text-subtext shrink overflow-hidden whitespace-nowrap min-w-0">
                {currentPage}/{totalPages}
            </span>
            <IconButton size="lg" className="button-icon-reroll" onclick={() => navigateSwipe(1)}>
                <ArrowRightIcon />
            </IconButton>
            {#if !altGreeting && !swipeNavigationOnly}
                <IconButton size="lg" className="button-icon-reroll" onclick={confirmReroll}>
                    <RefreshCcwIcon />
                </IconButton>
            {/if}
        </fieldset>
    {/if}
{/snippet}

{#snippet senderIcon()}
    {#if !blankMessage && !uiState.hideIcon && !hideSender}
        {const size = $derived((DBState.db.iconsize * 3.5) / 100)}
        {const width = $derived(`width:${size}rem;min-width:${size}rem;`)}
        {const square = $derived(width + `height:${size}rem`)}
        {#await img}
            <div class="shadow-lg bg-button rounded-md" style={square}></div>
        {:then background}
            {#if !background}
                <AvatarFallback className="shadow-lg rounded-md" style={square} iconSize={DBState.db.iconsize * 0.3} />
            {:else}
                <div
                    class="shadow-lg bg-subtext rounded-md"
                    style={background + (largePortrait ? width + `height:${size / 0.75}rem` : square)}
                ></div>
            {/if}
        {/await}
    {/if}
{/snippet}

{#if disabled === true}
    <div class="w-full border-t-2 border-dashed border-primary"></div>
{/if}
<div
    class="flex max-w-full justify-center risu-chat"
    bind:this={partialEditRoot}
    data-chat-index={idx}
    data-chat-id={selectedMessage?.chatId ?? ''}
    data-partial-edit-disabled={controlDisabled.messageChange}
    data-partial-edit-translated={translated && DBState.db.translatorType === 'llm'}
    data-partial-edit-bilingual={translated && showTranslationSource}
    onclickcapture={handleButtonTriggerWithin}
    onsubmitcapture={handleFormSubmitWithin}
>
    {#if DBState.db.theme === ''}
        <div
            class="text-maintext grow max-w-full sm:px-4"
            class:py-2={isBranchedFromComment}
            class:py-4={!isBranchedFromComment}
        >
            {#if !blankMessage}
                <div
                    class="chat-message-shell flex flex-col w-full min-w-0 {chatWidthClass(
                        DBState.db.standardChatWidth,
                    )} mx-auto bg-lightbg sm:rounded-lg md:[--chat-shell-inline-padding:2rem]"
                    class:chat-message-shell-sticky={DBState.db.stickyChatToolbar}
                    style:--chat-toolbar-row-height={chatToolbarRowHeight}
                    style:--chat-toolbar-icon-inset={`${iconButtonEdgeInset('lg')}px`}
                    style:--chat-toolbar-pixel={`${getPhysicalPixelQuantum(devicePixelRatio.current ?? 1)}px`}
                >
                    {#if !hideSender}
                        <div class="flex items-center gap-3 mb-4">
                            {@render senderIcon()}
                            {#if !uiState.hideIcon}
                                <span class="text-lg sm:text-xl text-maintext">{name}</span>
                            {/if}
                        </div>
                    {/if}
                    <div class="chat-message-body mb-3 leading-relaxed">
                        {@render textBox()}
                    </div>
                    {#if DBState.db.stickyChatToolbar}
                        {@render stickyChatFooter()}
                    {:else}
                        <div
                            class="chat-toolbar-row chat-toolbar-container flex items-center justify-between pt-2 border-t border-darkborderc border-opacity-30 text-subtext gap-2"
                        >
                            <div class="chat-toolbar-generation-info">
                                {@render genInfo()}
                            </div>
                            <div class="chat-message-actions w-auto ml-auto">
                                {@render iconButtons()}
                            </div>
                        </div>
                    {/if}
                </div>
            {:else if isComment}
                <div
                    class="flex flex-col w-full min-w-0 {chatWidthClass(
                        DBState.db.standardChatWidth,
                    )} mx-auto px-4 sm:px-8"
                >
                    {#if isBranchedFromComment}
                        {@render branchedFromCommentRow()}
                    {:else}
                        <div class="flexium items-center">
                            {@render iconButtons()}
                        </div>
                        {@render textBox()}
                    {/if}
                </div>
            {/if}
        </div>
    {:else}
        <div
            class="text-maintext mt-1 ml-4 mr-4 mb-1 px-2 bg-transparent grow flexium items-start max-w-full"
            class:py-1={isBranchedFromComment}
            class:py-2={!isBranchedFromComment}
        >
            {#if DBState.db.theme === 'mobilechat' && !blankMessage}
                <div class={role === 'user' ? 'flex items-start w-full justify-end' : 'flex items-start'}>
                    {#if role !== 'user'}
                        {@render senderIcon()}
                    {/if}
                    <div
                        class="bg-darkbg rounded-lg p-3 max-w-[70%] mx-2"
                        class:rounded-tl-none={role !== 'user'}
                        class:rounded-tr-none={role === 'user'}
                    >
                        <p class="text-maintext">{@render textBox()}</p>
                        {#if selectedMessage?.time}
                            <span class="text-xs text-subtext mt-1 block">
                                {formatChatTime(selectedMessage.time)}
                            </span>
                        {/if}
                    </div>
                    {#if role === 'user'}
                        {@render senderIcon()}
                    {/if}
                </div>
            {:else if DBState.db.theme === 'customHTML' && !blankMessage}
                <CustomChatLayout
                    container={partialEditRoot}
                    cbsConditions={getCbsCondition()}
                    {textBox}
                    {senderIcon}
                    {iconButtons}
                    {genInfo}
                />
            {:else if stickyChatToolbarVariant === 'floating' && !blankMessage}
                {@render senderIcon()}
                <span
                    class="chat-toolbar-message chat-toolbar-container flex flex-col ml-4 w-full max-w-full min-w-0"
                    style:--chat-toolbar-row-height={chatToolbarRowHeight}
                >
                    <div class="chat-message-title flexium items-center chat-width">
                        {#if !uiState.hideIcon && !hideSender}
                            <div class="chat-width text-xl unmargin text-maintext flex items-center">
                                <span>{name}</span>
                            </div>
                        {/if}
                        {#if !DBState.db.stickyChatToolbar}
                            {@render iconButtons()}
                        {/if}
                    </div>
                    {#if DBState.db.stickyChatToolbar}
                        {#key DBState.db.theme}
                            <span class="chat-toolbar-stick-anchor" aria-hidden="true"></span>
                            {@render floatingChatToolbar()}
                        {/key}
                    {:else}
                        {@render genInfo()}
                    {/if}
                    {@render textBox()}
                </span>
            {:else if isBranchedFromComment}
                <span class="w-full max-w-full min-w-0">
                    {@render branchedFromCommentRow()}
                </span>
            {:else}
                {@render senderIcon()}
                <span class="flex flex-col ml-4 w-full max-w-full min-w-0">
                    <div class="flexium items-center chat-width">
                        {#if !blankMessage && !uiState.hideIcon && !hideSender}
                            <div class="chat-width text-xl unmargin text-maintext flex items-center">
                                <span>{name}</span>
                            </div>
                        {/if}
                        {@render iconButtons()}
                    </div>
                    {@render genInfo()}
                    {@render textBox()}
                </span>
            {/if}
        </div>
    {/if}
</div>

{#if disabled}
    <div
        class={{
            'w-full border-t-2 border-dashed': true,
            'border-primary': disabled === true,
            'border-warning': disabled === 'allBefore',
        }}
    ></div>
{/if}

<style>
    .chat-toolbar-container {
        container: chat-message / inline-size;
    }

    .chat-toolbar-row {
        white-space: nowrap;
    }

    .risu-chat :global(.chat-generation-info) {
        height: var(--icon-cell-size);
        white-space: nowrap;
    }

    @container chat-message (width < 40rem) {
        .chat-toolbar-label {
            display: none;
        }
    }

    .chat-toolbar-sticky-layer {
        position: sticky;
        top: var(--chat-toolbar-sticky-top);
        z-index: var(--risu-z-sticky);
        isolation: isolate;
        display: flex;
        justify-content: flex-end;
        width: 100%;
        max-width: 100%;
        margin-block: 0.25rem;
        pointer-events: none;
    }

    .chat-toolbar-sticky-footer-layer {
        --chat-toolbar-sticky-bottom: 0px;
        top: auto;
        bottom: var(--chat-toolbar-sticky-bottom);
        width: calc(100% + var(--chat-shell-inline-padding) + var(--chat-shell-inline-padding));
        max-width: none;
        margin: 0 calc(0px - var(--chat-shell-inline-padding));
    }

    .chat-toolbar-sticky-footer-layer.chat-toolbar-above-fixed-composer {
        --chat-toolbar-sticky-bottom: var(--chat-fixed-composer-height, 0px);
    }

    /* A stable flow origin prevents Firefox raster shifts as the message grows. */
    :global(.default-chat-screen[data-chat-history-read]) .chat-toolbar-sticky-footer-layer.chat-toolbar-stable-origin {
        order: -1;
        top: calc(100% - var(--chat-toolbar-footer-height, 0px) - var(--chat-toolbar-sticky-bottom));
        bottom: auto;
    }

    /* Snap SVG and text together before the sticky translation is applied. */
    :global(.default-chat-screen[data-chat-history-read])
        .chat-toolbar-stable-origin
        .chat-toolbar-sticky-footer-content {
        position: relative;
        top: var(--chat-toolbar-footer-phase, 0px);
    }

    :global(.default-chat-screen[data-chat-history-read])
        .chat-message-shell:has(> .chat-toolbar-stable-origin)
        > :first-child {
        margin-top: calc(0px - var(--chat-toolbar-footer-height, 0px));
    }

    :global(.default-chat-screen[data-chat-history-read])
        .chat-message-shell:has(> .chat-toolbar-stable-origin)::after {
        content: '';
        flex: 0 0 var(--chat-toolbar-footer-height, 0px);
    }

    .chat-toolbar-message {
        --chat-toolbar-sticky-top: max(2rem, calc(env(safe-area-inset-top) + 0.25rem));
    }

    .chat-message-title {
        min-height: var(--chat-toolbar-row-height);
    }

    .chat-toolbar-stick-anchor {
        align-self: flex-end;
        width: 1px;
        height: 1px;
        margin-bottom: -1px;
        transform: translateY(calc(0px - var(--chat-toolbar-row-height) - var(--chat-toolbar-sticky-top)));
        opacity: 0;
        pointer-events: none;
    }

    .chat-toolbar-floating-layer {
        --chat-toolbar-sticky-top: inherit;
        align-self: flex-end;
        width: fit-content;
        margin: calc(0px - var(--chat-toolbar-row-height)) 0 0.25rem;
    }

    .chat-toolbar-floating-card {
        position: relative;
        z-index: 0;
        display: flex;
        flex-direction: row;
        align-items: center;
        gap: 0.125rem;
        width: fit-content;
        max-width: 100%;
        pointer-events: auto;
    }

    :global(.chat-toolbar-is-stuck) .chat-toolbar-floating-card::before {
        content: '';
        position: absolute;
        inset: -0.25rem -0.375rem;
        z-index: -1;
        border: 1px solid color-mix(in srgb, var(--risu-theme-lightborderc) 50%, transparent);
        border-radius: 0.5rem;
        background: var(--chat-toolbar-floating-bg);
        box-shadow: 0 0.375rem 1.25rem color-mix(in srgb, var(--risu-theme-darkbg) 40%, transparent);
        -webkit-backdrop-filter: blur(12px) saturate(1.15);
        backdrop-filter: blur(12px) saturate(1.15);
        pointer-events: none;
    }

    .chat-toolbar-floating-card .chat-toolbar-generation-info {
        order: -1;
    }

    .chat-toolbar-floating-card .chat-toolbar-actions {
        align-self: flex-end;
        margin-left: 0;
    }

    .chat-toolbar-floating-card .chat-toolbar-generation-info :global(.chat-generation-info) {
        width: auto;
    }

    .chat-toolbar-sticky-footer {
        width: 100%;
        max-width: 100%;
        padding: 0 var(--chat-shell-inline-padding) var(--chat-shell-block-padding);
        background: var(--risu-theme-lightbg);
        color: var(--risu-theme-subtext);
        pointer-events: auto;
    }

    .chat-toolbar-sticky-footer-content {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.5rem;
        width: 100%;
        max-width: 100%;
        padding-top: 0.5rem;
        border-top: 1px solid color-mix(in srgb, var(--risu-theme-darkborderc) 30%, transparent);
    }

    .chat-message-shell {
        --chat-shell-inline-padding: 1rem;
        --chat-shell-block-padding: 1.5rem;
        --chat-toolbar-footer-height: calc(
            var(--chat-toolbar-row-height) + 0.5rem + 1px + var(--chat-shell-block-padding)
        );
        --chat-toolbar-footer-row-offset: calc(
            var(--chat-toolbar-icon-inset) - var(--chat-toolbar-row-height) - var(--chat-shell-block-padding)
        );
        --chat-toolbar-footer-phase: calc(
            round(nearest, var(--chat-toolbar-footer-row-offset), var(--chat-toolbar-pixel)) -
                var(--chat-toolbar-footer-row-offset)
        );
        padding: var(--chat-shell-block-padding) var(--chat-shell-inline-padding);
    }

    .chat-message-shell.chat-message-shell-sticky {
        padding-bottom: 0;
    }

    .chat-toolbar-generation-info {
        flex: 0 1 auto;
        min-width: 0;
        max-width: 100%;
    }

    .chat-toolbar-generation-info :global(.chat-generation-info) {
        width: auto;
        max-width: 100%;
    }

    .chat-toolbar-actions {
        flex: 0 0 auto;
        margin-left: auto;
    }
</style>
