<script lang="ts" module>
    import { SvelteSet, createSubscriber } from 'svelte/reactivity'

    // Session-only like the translation toggle, keyed by message identity so it survives remounts.
    const flippedTranslationSourceMessages = new SvelteSet<string>()

    type StickyAnchorCallback = (stuck: boolean) => void

    interface StickyAnchorObserverRecord {
        observer: IntersectionObserver
        callbacks: Map<Element, StickyAnchorCallback>
    }

    const stickyAnchorObservers = new WeakMap<HTMLElement, StickyAnchorObserverRecord>()

    function observeStickyAnchor(root: HTMLElement, anchor: HTMLElement, callback: StickyAnchorCallback) {
        let record = stickyAnchorObservers.get(root)
        if (!record) {
            const callbacks = new Map<Element, StickyAnchorCallback>()
            const observer = new IntersectionObserver(
                entries => {
                    let fallbackRootTop: number | undefined
                    for (const entry of entries) {
                        const rootTop = entry.rootBounds?.top ?? (fallbackRootTop ??= root.getBoundingClientRect().top)
                        callbacks.get(entry.target)?.(!entry.isIntersecting && entry.boundingClientRect.top <= rootTop)
                    }
                },
                { root, threshold: 0 },
            )
            record = { observer, callbacks }
            stickyAnchorObservers.set(root, record)
        }

        record.callbacks.set(anchor, callback)
        record.observer.observe(anchor)

        return () => {
            record?.observer.unobserve(anchor)
            record?.callbacks.delete(anchor)
            if (record?.callbacks.size === 0) {
                record.observer.disconnect()
                stickyAnchorObservers.delete(root)
            }
        }
    }
</script>

<script lang="ts">
    import { contextAction } from 'src/ts/gui/longtouch'
    import {
        ArrowLeftIcon,
        ArrowLeftRightIcon,
        ArrowRightIcon,
        BookmarkIcon,
        BotIcon,
        CopyIcon,
        ImagePlusIcon,
        MessageSquareOffIcon,
        MessageSquarePlusIcon,
        LanguagesIcon,
        LinkIcon,
        SquarePenIcon,
        RefreshCcwIcon,
        SplitIcon,
        TrashIcon,
        Volume2Icon,
        ScissorsIcon,
        EyeOffIcon,
    } from '@lucide/svelte'
    import { getChatPage } from 'src/ts/storage/chatSelection.svelte'
    import { deleteMessages, editMessageWithUndo } from 'src/ts/chatUndo'

    import {
        changeChatTo,
        foldChatToMessage,
        getFileSrc,
        createPersistedChatCopy,
        requestImmediateSave,
    } from 'src/ts/globalApi.svelte'
    import { DEFAULT_TEXT_SCREEN_COLOR } from 'src/ts/gui/textOutline'
    import { runLuaInteractionTrigger } from 'src/ts/process/scriptings'
    import { parseChatDisplayMessage, previewOutputScripts, risuChatParser } from 'src/ts/process/scripts'
    import { runTrigger } from 'src/ts/process/triggers'
    import { commitTriggerChat } from 'src/ts/process/triggerOrigin'
    import { sayTTS } from 'src/ts/process/tts'
    import {
        DBState,
        invalidateChatMessageRender,
        renderRevision,
        triggerRuntime,
        selIdState,
        uiState,
    } from 'src/ts/stores.svelte'
    import { mdViewport } from 'src/ts/gui/breakpoints'
    import { devicePixelRatio } from 'svelte/reactivity/window'
    import { getPhysicalPixelQuantum } from 'src/ts/gui/physicalPixel'

    import { getUserIcon, getUserName, sleep } from 'src/ts/util'
    import { onMount, tick, untrack } from 'svelte'
    import type { Attachment } from 'svelte/attachments'
    import { createEntityId } from 'src/ts/id'
    import { language } from '../../lang'
    import {
        alertClear,
        alertConfirm,
        alertConfirmMulti,
        alertError,
        alertInput,
        alertRequestData,
        alertWait,
        notifyError,
        notifyInfo,
        notifySuccess,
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
    import { getParsedGuiHtml } from './guiHtmlRenderCache'
    import { observeWithinChatViewport } from 'src/ts/chatViewportObserver'
    import { isMobile } from 'src/ts/platform'
    import PopupButton from '../UI/PopupButton.svelte'
    import { closePopupMenu } from '../UI/PopupMenuHost.svelte'
    import {
        createRevenantChatTranslationRecovery,
        type RevenantChatTranslationRecoveryContext,
        type RevenantChatTranslationRecoveryScope,
    } from 'src/ts/process/revenant/recovery'
    import { resolveRequestDiagnosticContext } from 'src/ts/requestDiagnostics'
    import type { RevenantChatMessageTranslationTarget } from 'src/ts/process/revenant'
    import IconButton, { iconButtonEdgeInset, iconButtonSizeValues } from '../UI/components/IconButton.svelte'
    import IconButtonGroup from '../UI/components/IconButtonGroup.svelte'
    import { PRODUCT_NAME } from 'src/ts/branding'
    import { copyText, keiClipboardEnabled, writeSystemClipboard } from 'src/ts/clipboard/keiClipboard.svelte'
    import {
        hasSharedTranslationTask,
        subscribeSharedTranslationTaskChanges,
        subscribeTranslationResume,
    } from './chatBodyRenderController.svelte'
    import type { ChatScrollController } from './chatScroll'
    import ChatAdaptiveAction from './ChatAdaptiveAction.svelte'
    import { Item as DropdownMenuItem } from '../UI/components/dropdown-menu'
    import DropdownMenuHelp from '../UI/components/DropdownMenuHelp.svelte'
    import AvatarFallback from '../UI/AvatarFallback.svelte'
    import {
        bookmarkKey,
        bookmarkState,
        createBookmark,
        deleteBookmark,
        ensureBookmarkCatalog,
    } from 'src/ts/bookmarks/bookmarkService.svelte'
    import { canonicalizeInlayTokens } from 'src/ts/util/inlayTokens'
    import {
        addChatInlaysToCharacterAssets,
        addGeneratedInlayToCharacter,
        GeneratedInlayAssetError,
        type GeneratedImageAssetTarget,
    } from 'src/ts/imageGeneration/addInlayToCharacter'

    let translating = $state(false)
    let editMode = $state(false)
    let editDraft = $state('')
    let statusMessage: string = $state('')
    let retranslate = $state(false)
    let editTranslationMode = $state(false)
    let editTranslationKeyMode = $state(false)
    let editTranslationText = $state('')
    let editTranslationCacheKey = $state<string | null>(null)
    let translationRevision = $state(0)
    let originalEditTranslationKey = $state<string | null>(null)
    let bodyRoot: HTMLElement | null = $state(null)
    let partialEditRoot: HTMLDivElement | null = $state(null)
    let floatingToolbarStuck = $state(false)
    const chatToolbarRowHeight = `${iconButtonSizeValues.lg.cell}px`
    const stickyChatToolbarVariant = $derived(getStickyChatToolbarVariant(DBState.db.theme))
    const generationInfoAlignsLeft = $derived(DBState.db.theme === '')
    const floatingToolbarBackground = $derived(
        DBState.db.theme === 'waifu'
            ? `${DBState.db.textScreenColor ?? DEFAULT_TEXT_SCREEN_COLOR}80`
            : 'color-mix(in srgb, var(--risu-theme-lightbg) 72%, transparent)',
    )
    let activeTranslationTasks = 0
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

    function toggleMessageRole() {
        const currentCharacter = DBState.db.characters[selIdState.selId]
        const currentMessage = currentCharacter?.chats[getChatPage(currentCharacter)]?.message?.[idx]
        if (!currentMessage) return
        currentMessage.role = currentMessage.role === 'char' ? 'user' : 'char'
        invalidateChatMessageRender(idx)
    }

    let addingImageGenerationAsset = $state(false)

    async function addImageGenerationAsset() {
        if (addingImageGenerationAsset) return
        const currentCharacter = DBState.db.characters[selIdState.selId]
        if (currentCharacter?.type !== 'character') return
        const currentMessage = currentCharacter.chats[getChatPage(currentCharacter)]?.message?.[idx]
        if (!currentMessage || currentMessage.kind !== 'imageGeneration') return

        addingImageGenerationAsset = true
        try {
            const actions: { id: GeneratedImageAssetTarget; label: string }[] = [
                { id: 'icon', label: language.charIcon },
                { id: 'additional', label: language.additionalAssets },
            ]
            const selected = await alertConfirmMulti(language.addInlayImagePrompt, actions)
            if (selected < 0 || !actions[selected]) return

            await addGeneratedInlayToCharacter(currentMessage.data, currentCharacter, actions[selected].id)
            await requestImmediateSave({ characterIds: [currentCharacter.chaId] })
            notifySuccess(language.inlayImageAddedToAssets)
        } catch (error) {
            alertError(error instanceof GeneratedInlayAssetError ? language.inlayGallery.inlayMissing : error)
        } finally {
            addingImageGenerationAsset = false
        }
    }

    async function addChatImagesToAssets(event: MouseEvent) {
        event.preventDefault()
        // Right-click does not trigger the item's select, so the menu has to be closed by hand.
        closePopupMenu()
        if (addingImageGenerationAsset) return
        const currentCharacter = DBState.db.characters[selIdState.selId]
        if (currentCharacter?.type !== 'character') return
        const messages = currentCharacter.chats[getChatPage(currentCharacter)]?.message
        if (!messages) return

        addingImageGenerationAsset = true
        try {
            const added = await addChatInlaysToCharacterAssets(
                messages.map(message => message.data),
                currentCharacter,
            )
            if (added === 0) {
                notifyInfo(language.noChatImagesAddedToAssets)
                return
            }
            await requestImmediateSave({ characterIds: [currentCharacter.chaId] })
            notifySuccess(language.chatImagesAddedToAssets(added))
        } catch (error) {
            alertError(error)
        } finally {
            addingImageGenerationAsset = false
        }
    }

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
            (DBState.db.translatorType === 'llm' && ((editMode && originalEditTranslationKey !== null) || translated)),
        ),
    )
    const translationTaskKey = $derived(
        renderCacheKey
            ? JSON.stringify([
                  renderCacheKey,
                  translationRecoveryTarget?.swipeId ?? (firstMessage ? currentPage - 1 : 0),
              ])
            : '',
    )
    const translationSourceIdentity = $derived(
        JSON.stringify([
            renderCacheKey,
            translationRecoveryTarget?.messageChatId ?? null,
            translationRecoveryTarget?.swipeId ?? (firstMessage ? currentPage - 1 : 0),
        ]),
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
    const trackSharedTranslationTasks = createSubscriber(update => subscribeSharedTranslationTaskChanges(update))
    const sharedTranslationPending = $derived.by(() => {
        trackSharedTranslationTasks()
        return hasSharedTranslationTask(translationTaskKey)
    })

    async function rm() {
        if (generationOwned) return
        const character = DBState.db.characters[selIdState.selId]
        const chat = character.chats[getChatPage(character)]
        const messages = chat.message
        const targetMessage = messages[idx]
        const cascadeCount = messages.length - idx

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
        const sel = await alertConfirmMulti(language.deleteMessageConfirm, actions)
        if (sel < 0) return
        const selectedAction = actions[sel]
        if (!selectedAction) return
        if (
            DBState.db.confirmMessageDelete &&
            !(await alertConfirm(language.confirmMessageDeletion(selectedAction.label)))
        ) {
            return
        }
        const currentCharacter = DBState.db.characters[selIdState.selId]
        const currentChat = currentCharacter?.chats[getChatPage(currentCharacter)]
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

    async function edit(nextMessage: string) {
        const character = DBState.db.characters[selIdState.selId]
        const chat = character.chats[getChatPage(character)]
        const msg = chat.message[idx]
        const canonicalMessage = canonicalizeInlayTokens(nextMessage)
        editMessageWithUndo(character, chat, msg, canonicalMessage)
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
        // Isolate the edit draft so streaming and recovery cannot overwrite typing.
        await preserveMessagePosition(() => {
            editDraft = message
            editTranslationKeyMode = false
            editMode = true
        })
        if (DBState.db.translatorType === 'llm') {
            const key = await getTranslationCacheKey()
            originalEditTranslationKey = (await getLLMCache(key)) === null ? null : key
            editTranslationKeyMode = originalEditTranslationKey !== null
        } else {
            editTranslationKeyMode = false
            originalEditTranslationKey = null
        }
    }

    async function saveOriginalEdit() {
        const oldKey = originalEditTranslationKey
        const shouldMigrateTranslationKey = editTranslationKeyMode
        const nextMessage = editDraft
        if (shouldMigrateTranslationKey && oldKey) {
            const nextDisplay = getDisplayMessage(nextMessage)
            const newKey = await getTranslationCacheKey(nextDisplay)
            // Copy the cached translation before publishing the source to avoid a transient cache miss.
            if (await copyLLMCache(oldKey, newKey)) {
                preservedTranslationMessage = nextMessage
            }
        }
        await preserveMessagePosition(async () => {
            editMode = false
            editTranslationKeyMode = false
            await edit(nextMessage)
            displaya(nextMessage)
        })

        originalEditTranslationKey = null
    }

    async function getTranslationPartialEditContext() {
        if (!translated || DBState.db.translatorType !== 'llm') {
            return null
        }

        const key = await getTranslationCacheKey()
        const data = await getLLMCache(key)
        if (data === null) {
            return null
        }

        return { key, data }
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
            if (editTranslationMode) editTranslationText = data
        })
    }

    // Partial edits keep the translation linked, like the full editor's keep-translation toggle.
    async function handlePartialEditOriginalSave(event: Event) {
        event.preventDefault()
        const { data, translation } = (
            event as CustomEvent<{
                data: string
                translation?: { key: string; data: string }
            }>
        ).detail
        // Resolve the message before awaiting the cache: the user may switch rooms meanwhile.
        const character = DBState.db.characters[selIdState.selId]
        const chat = character?.chats[getChatPage(character)]
        const target = chat?.message[idx]
        if (!target) return
        const before = target.data
        if (DBState.db.translatorType === 'llm') {
            const oldKey = await getTranslationCacheKey()
            const newKey = await getTranslationCacheKey(getDisplayMessage(data))
            const value = translation?.data ?? (await getLLMCache(oldKey))
            if (value !== null && (translation || newKey !== oldKey)) {
                // Copied, not moved, so undoing the source edit lands back on the old translation.
                // Replacing another translation under the new key needs its own undo.
                const replaced = newKey !== oldKey ? await getLLMCache(newKey) : null
                await setLLMCache(newKey, value, {
                    undo: newKey === oldKey || (replaced !== null && replaced !== value),
                })
                if (newKey !== oldKey) preservedTranslationMessage = data
            }
        }
        if (target.data !== before || !chat.message.includes(target)) return
        await preserveMessagePosition(() => {
            editMessageWithUndo(character, chat, target, canonicalizeInlayTokens(data))
            const shownCharacter = DBState.db.characters[selIdState.selId]
            if (shownCharacter?.chats[getChatPage(shownCharacter)] === chat) displaya(data)
        })
    }

    function getCbsCondition(): CbsConditions {
        const char = DBState.db.characters[selIdState.selId]
        return {
            firstmsg: firstMessage,
            chatRole: char?.chats[getChatPage(char)]?.message?.[idx]?.role ?? role ?? null,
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
        const currentCharacter = DBState.db.characters[selIdState.selId]
        const message = currentCharacter?.chats?.[getChatPage(currentCharacter)]?.message?.[idx]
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
        (DBState.db.translatorType === 'llm' ? sharedTranslationPending && !autoTranslationSuppressed : translating) ||
            (revenantTranslationRecoverySnapshot.pending && !autoTranslationSuppressed),
    )
    const revenantTranslationInspectionReady = $derived(revenantTranslationRecovery.inspectionReady)

    async function loadTranslationForEdit() {
        const key = await getTranslationCacheKey()
        const cached = await getLLMCache(key)
        await preserveMessagePosition(() => {
            editTranslationCacheKey = key
            editTranslationText = cached ?? ''
            editTranslationMode = true
        })
    }

    async function saveTranslationEdit() {
        const key = editTranslationCacheKey
        if (key === null) return
        await setLLMCache(key, editTranslationText, { undo: true })
        await preserveMessagePosition(() => {
            editTranslationMode = false
            editTranslationCacheKey = null
        })
    }

    async function cancelOriginalEdit() {
        await preserveMessagePosition(() => {
            editMode = false
            editTranslationKeyMode = false
            originalEditTranslationKey = null
        })
    }

    function isTranslationBusy() {
        return translationPending || retranslate
    }

    function isTranslationControlBusy() {
        return isTranslationBusy() || !revenantTranslationInspectionReady
    }

    // Keep ChatBody mounted during edits because remounting leaves it empty until the next commit.
    const currentTextEditActive = $derived(editMode || editTranslationMode)
    const controlDisabled = $derived.by(() => ({
        translationToggle:
            generationOwned ||
            currentTextEditActive ||
            (isTranslationControlBusy() && cancelTranslationRequest === null),
        translationAction: generationOwned || currentTextEditActive || isTranslationControlBusy(),
        swipe: generationOwned || currentTextEditActive || isTranslationBusy(),
        edit:
            generationOwned ||
            isTranslationBusy() ||
            (translated && DBState.db.translatorType === 'llm' && !revenantTranslationInspectionReady),
        partialEdit: generationOwned || currentTextEditActive || isTranslationBusy(),
    }))

    function updateTranslationTasks(delta: 1 | -1) {
        activeTranslationTasks = Math.max(0, activeTranslationTasks + delta)
        translating = activeTranslationTasks > 0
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
        const cacheKey = await getTranslationCacheKey()
        const cached = await getLLMCache(cacheKey)
        if (sourceIdentity !== translationSourceIdentity || hasSharedTranslationTask(translationTaskKey)) return

        if (cached === null && revenantTranslationRecoverySnapshot.pending) return

        // Mobile suspension can delay DOM updates after cache writes. Reconcile translation state on resume.
        activeTranslationTasks = 0
        translating = false
        cancelTranslationRequest = null
        retranslate = false
        if (cached === null) translated = false
        translationRevision += 1
    }

    function toggleTranslation() {
        if (!isTranslationControlBusy()) translated = !translated
    }

    function resetTranslationState() {
        translated = false
        retranslate = false
        translationCacheOnly = false
    }

    // Reset translation when the source changes so an old swipe cannot translate the replacement.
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
            if (isTranslationBusy()) {
                autoTranslationSuppressed = true
                cancelTranslationRequest?.()
                resetTranslationState()
                return
            }
            // Turning translation off also suppresses auto-translation for the original.
            autoTranslationSuppressed = translated
            toggleTranslation()
        })
    }

    // Right-click flips source display for this message only, against the global setting.
    async function toggleScopedTranslationSource(event: MouseEvent) {
        if (!translationSourceAvailable) return
        event.preventDefault()
        if (controlDisabled.translationToggle) return
        const identity = translationSourceIdentity
        await preserveMessagePosition(() => {
            if (!flippedTranslationSourceMessages.delete(identity)) flippedTranslationSourceMessages.add(identity)
            if (!translated && !isTranslationBusy()) {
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
        if (controlDisabled.swipe) return
        await preserveMessagePosition(change)
    }

    async function toggleCurrentTextEdit() {
        if (isTranslationBusy()) return
        if (editTranslationMode) {
            await saveTranslationEdit()
            return
        }
        if (editMode) {
            await saveOriginalEdit()
            return
        }
        if (translated && DBState.db.translatorType === 'llm') {
            if (isTranslationControlBusy()) return
            await loadTranslationForEdit()
            return
        }
        await enterEditMode()
    }

    async function editOppositeText(event: MouseEvent) {
        // Preserve the browser context menu when translation has no editable LLM cache.
        if (DBState.db.translatorType !== 'llm') return
        event.preventDefault()
        if (isTranslationBusy()) return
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

    const embeddableImageSource = /^(?:https?:|data:|\/)/

    // Clipboard HTML must carry pixels inline: pasted targets cannot reach local asset URLs.
    async function imageSourceToJpegDataUrl(src: string, quality: number): Promise<string | null> {
        const response = await fetch(new URL(src, window.location.origin))
        if (!response.ok) return null
        const objectUrl = URL.createObjectURL(await response.blob())
        try {
            const image = new Image()
            image.src = objectUrl
            await image.decode()
            const canvas = document.createElement('canvas')
            const context = canvas.getContext('2d')
            if (!context) return null
            canvas.width = image.naturalWidth
            canvas.height = image.naturalHeight
            context.drawImage(image, 0, 0)
            return canvas.toDataURL('image/jpeg', quality)
        } finally {
            URL.revokeObjectURL(objectUrl)
        }
    }

    function getDisplayMessage(message: string) {
        return parseChatDisplayMessage(message, { name, chatID: idx, cbsConditions: getCbsCondition() })
    }

    function displaya(message: string) {
        msgDisplay = getDisplayMessage(message)
    }

    const setStatusMessage = (message: string, timeout: number = 0) => {
        statusMessage = message
        if (timeout === 0) return
        setTimeout(() => {
            statusMessage = ''
        }, timeout)
    }

    let blankMessage = $derived(
        ((message === '{{none}}' || message === '{{blank}}' || message === '') && idx === -1 && !altGreeting) ||
            isComment,
    )
    const isBranchedFromComment = $derived(
        Boolean(isComment && message?.startsWith('{{specialcomment::branchedfrom::')),
    )
    let chatWidthClass = $derived(
        DBState.db.standardChatWidth === 'full'
            ? 'max-w-full'
            : DBState.db.standardChatWidth === 'wide'
              ? 'max-w-6xl'
              : 'max-w-3xl',
    )

    const trackFloatingToolbar: Attachment<HTMLElement> = node => {
        const anchor = node.previousElementSibling as HTMLElement | null
        const scrollRoot = node.closest('.default-chat-screen') as HTMLElement | null
        if (!anchor || !scrollRoot || typeof IntersectionObserver === 'undefined') {
            floatingToolbarStuck = false
            return
        }

        const stopObserving = observeStickyAnchor(scrollRoot, anchor, stuck => {
            floatingToolbarStuck = stuck
        })

        return () => {
            stopObserving()
            floatingToolbarStuck = false
        }
    }

    let outputPreviewRun = 0
    $effect.pre(() => {
        // Script-driven display reloads can change the result without changing the source message.
        void renderRevision.display
        const run = ++outputPreviewRun
        if (!isStreamingDisplay) {
            displaya(message)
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
                if (run === outputPreviewRun) displaya(preview)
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

    $effect(() => {
        const element = partialEditRoot
        if (!element || DBState.db.theme !== 'customHTML') return
        if (typeof IntersectionObserver === 'undefined') return

        // Keep content ready until the observer supplies its first result.
        element.dataset.risuCustomHtmlVisible = 'true'
        const stopObserving = observeWithinChatViewport(
            [element],
            (_target, visible) => {
                element.dataset.risuCustomHtmlVisible = visible ? 'true' : 'false'
            },
            { once: false },
        )
        return () => {
            stopObserving()
            delete element.dataset.risuCustomHtmlVisible
        }
    })

    function RenderGUIHtml(html: string) {
        try {
            const expandedHtml = risuChatParser(html ?? '', { cbsConditions: getCbsCondition() })
            return getParsedGuiHtml(expandedHtml)
        } catch {
            const placeholder = document.createElement('div')
            return placeholder
        }
    }

    const renderedGuiHtml = $derived.by(() => {
        if (DBState.db.theme !== 'customHTML') {
            return null
        }

        return RenderGUIHtml(DBState.db.guiHTML)
    })

    async function applyInteraction(
        characterId: string,
        chatId: string,
        run: () => Promise<{ chat: Chat; chatSaved?: boolean } | null | undefined>,
    ) {
        // Keep translated output across triggers only when its translation is cached.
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

    // These edits leave translatable text unchanged, so reuse the existing translation cache.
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

    let bookmarkTarget = $derived.by(() => {
        const character = DBState.db.characters[selIdState.selId]
        const chat = character?.chats[getChatPage(character)]
        const messageId = chat?.message[idx]?.chatId
        return character?.chaId && chat?.id && messageId
            ? { characterId: character.chaId, chatId: chat.id, messageId }
            : null
    })
    let isBookmarked = $derived(bookmarkTarget ? bookmarkState.keys.has(bookmarkKey(bookmarkTarget)) : false)

    async function toggleBookmark() {
        await ensureBookmarkCatalog()
        const chat = DBState.db.characters[selIdState.selId].chats[getChatPage(DBState.db.characters[selIdState.selId])]

        if (!chat.message[idx]) return

        let messageId = chat.message[idx]?.chatId
        const messageContent = chat.message[idx]?.data

        const assignedMessageId = !messageId
        if (assignedMessageId) {
            messageId = createEntityId()
            chat.message[idx].chatId = messageId
        }

        const characterId = DBState.db.characters[selIdState.selId].chaId
        const target = { characterId, chatId: chat.id, messageId }
        if (assignedMessageId) {
            await requestImmediateSave({
                characterIds: [characterId],
                chatTargets: [{ characterId, chatId: chat.id }],
            })
        }
        if (isBookmarked) {
            await deleteBookmark(target)
        } else {
            const msgSender = chat.message[idx]?.role === 'user' ? getUserName() : name
            const newName = await alertInput(language.bookmarkAskNameOrDefault, [], '')
            let bookmarkName: string

            if (newName && newName.trim() !== '') {
                bookmarkName = newName.trim()
            } else {
                let defaultName

                const blacklist = [
                    '!',
                    '@',
                    '#',
                    '$',
                    '%',
                    '^',
                    '&',
                    '*',
                    '(',
                    ')',
                    '_',
                    '+',
                    '-',
                    '=',
                    '[',
                    ']',
                    '{',
                    '}',
                    '|',
                    ';',
                    ':',
                    '"',
                    "'",
                    ',',
                    '.',
                    '<',
                    '>',
                    '/',
                    '?',
                ]
                let lines = messageContent.split('\n')
                lines = lines.splice(Math.floor(lines.length * 0.5))
                for (const line of lines) {
                    if (line && !blacklist.some(char => line.startsWith(char))) {
                        defaultName = line.trim().slice(0, 50) + '...'
                        break
                    }
                }
                if (!defaultName) {
                    defaultName = messageContent.slice(0, 50) + '...'
                }
                bookmarkName = msgSender + '| ' + defaultName
            }
            await createBookmark(target, bookmarkName)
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
            {const diagnosticMessage = $derived(
                idx >= 0
                    ? DBState.db.characters[selIdState.selId].chats[
                          getChatPage(DBState.db.characters[selIdState.selId])
                      ].message[idx]
                    : undefined,
            )}
            {const diagnosticGenerationInfo = $derived(
                diagnosticMessage
                    ? resolveRequestDiagnosticContext(diagnosticMessage, messageGenerationInfo).generationInfo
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
            {#if editMode && originalEditTranslationKey !== null}
                <IconButton
                    expanded
                    className="button-icon-keep-translation text-sm"
                    active={editTranslationKeyMode}
                    activeColor="primary"
                    disabled={generationOwned || isTranslationBusy()}
                    aria-label={language.keepTranslation}
                    onclick={() => {
                        editTranslationKeyMode = !editTranslationKeyMode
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
    <div
        class="chat-toolbar-sticky-layer chat-toolbar-floating-layer"
        class:chat-toolbar-is-stuck={floatingToolbarStuck}
        {@attach trackFloatingToolbar}
    >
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
    {#if editTranslationMode}
        <Textarea
            bind:value={editTranslationText}
            commitMode="input"
            autoResize
            actionBar={false}
            fullwidth
            padding={false}
            contentClassName="p-2 message-edit-area"
            style={messageEditTextAreaStyle}
            onLongPress={() => {
                saveTranslationEdit()
            }}
        />
    {:else if editMode}
        <Textarea
            bind:value={editDraft}
            commitMode="input"
            autoResize
            actionBar={false}
            fullwidth
            padding={false}
            contentClassName="p-2 message-edit-area"
            style={messageEditTextAreaStyle}
            onLongPress={() => {
                void cancelOriginalEdit()
            }}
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
        <span
            class="text chat-width chattext prose minw-0"
            hidden={currentTextEditActive}
            bind:this={bodyRoot}
            onclick={async () => {
                if (DBState.db.clickToEdit && idx > -1 && !controlDisabled.partialEdit) {
                    await enterEditMode()
                }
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
            {@render iconButtons({ grow: false, compactComment: true })}
        </div>
    </div>
{/snippet}

{#snippet iconButtons(options: { applyTextColors?: boolean; grow?: boolean; compactComment?: boolean } = {})}
    <div
        class="flex items-center justify-end"
        class:grow={options.grow !== false}
        class:text-subtext={options.applyTextColors !== false}
    >
        {#if isComment}
            <IconButton
                size={options.compactComment ? 'default' : 'lg'}
                tone="destructive"
                className="button-icon-remove"
                onclick={async () => {
                    await rm()
                }}
            >
                <TrashIcon />
            </IconButton>
        {:else}
            <span class="text-xs">{statusMessage}</span>
            <IconButtonGroup size="lg" className="ml-2 justify-end">
                {#if mdViewport.current}
                    {@render ttsButton(false)}
                    {@render translationButton()}
                    {@render copyButton(false)}
                    {@render deleteButton(false)}
                    {#if DBState.db.characters[selIdState.selId] && idx > -1}
                        <PopupButton>
                            {@render minorMenuItems()}
                        </PopupButton>
                    {/if}
                {:else}
                    {@render translationButton()}
                    {#if DBState.db.characters[selIdState.selId] && idx > -1}
                        <PopupButton>
                            {@render copyButton(true)}
                            {@render ttsButton(true)}
                            {@render deleteButton(true)}
                            {@render minorMenuItems()}
                        </PopupButton>
                    {:else}
                        {@render copyButton(false)}
                        {@render ttsButton(false)}
                        {@render deleteButton(false)}
                    {/if}
                {/if}
                {#if firstMessage}
                    <IconButton
                        className={disabled === true ? 'text-danger' : ''}
                        onclick={async () => {
                            await sleep(1)
                            const chat =
                                DBState.db.characters[selIdState.selId].chats[
                                    getChatPage(DBState.db.characters[selIdState.selId])
                                ]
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
                <IconButtonGroup size="lg" className={isTranslationBusy() ? 'opacity-50' : ''}>
                    {@render rerolls()}
                </IconButtonGroup>
            </IconButtonGroup>
        {/if}
    </div>
{/snippet}

{#snippet copyButton(showNames: boolean)}
    {#if !blankMessage}
        <ChatAdaptiveAction
            menu={showNames}
            className="button-icon-copy"
            onclick={async () => {
                if (keiClipboardEnabled()) {
                    await copyText(msgDisplay)
                    notifyInfo(language.copied)
                    return
                }
                if (navigator.clipboard?.write) {
                    try {
                        alertWait(language.loading)
                        const root = document.querySelector(':root') as HTMLElement

                        const parser = new DOMParser()
                        const doc = parser.parseFromString(
                            await ParseMarkdown(msgDisplay, getCurrentCharacter(), 'normal', idx, getCbsCondition()),
                            'text/html',
                        )

                        doc.querySelectorAll('mark').forEach(el => {
                            const d = el.getAttribute('risu-mark')
                            if (d === 'quote1' || d === 'quote2') {
                                const newEle = document.createElement('div')
                                newEle.textContent = el.textContent
                                newEle.setAttribute(
                                    'style',
                                    `background: transparent; color: ${root.style.getPropertyValue(
                                        '--FontColorQuote' + d.slice(-1),
                                    )};`,
                                )
                                el.replaceWith(newEle)
                                return
                            }
                        })
                        doc.querySelectorAll('p').forEach(el => {
                            el.setAttribute('style', `color: ${root.style.getPropertyValue('--FontColorStandard')};`)
                        })
                        doc.querySelectorAll('em').forEach(el => {
                            el.setAttribute(
                                'style',
                                `font-style: italic; color: ${root.style.getPropertyValue('--FontColorItalic')};`,
                            )
                        })
                        doc.querySelectorAll('strong').forEach(el => {
                            el.setAttribute(
                                'style',
                                `font-weight: bold; color: ${root.style.getPropertyValue('--FontColorBold')};`,
                            )
                        })
                        doc.querySelectorAll('em strong').forEach(el => {
                            el.setAttribute(
                                'style',
                                `font-weight: bold; font-style: italic; color: ${root.style.getPropertyValue('--FontColorItalicBold')};`,
                            )
                        })
                        doc.querySelectorAll('strong em').forEach(el => {
                            el.setAttribute(
                                'style',
                                `font-weight: bold; font-style: italic; color: ${root.style.getPropertyValue('--FontColorItalicBold')};`,
                            )
                        })

                        const imgs = doc.querySelectorAll('img')
                        for (const img of imgs) {
                            img.setAttribute('alt', `from ${PRODUCT_NAME}`)
                            const url = img.getAttribute('src')

                            img.setAttribute(
                                'style',
                                `
                        max-width: 100%;
                        margin: 10px 0;
                        border-radius: 8px;
                        display: block;
                        margin-left: auto;
                        margin-right: auto;
                    `,
                            )

                            if (url && embeddableImageSource.test(url)) {
                                try {
                                    const dataURL = await imageSourceToJpegDataUrl(url, 0.6)
                                    if (dataURL) img.setAttribute('src', dataURL)
                                } catch (error) {
                                    console.error('Image error:', error)
                                }
                            }
                        }

                        const isUserMessage = role === 'user'
                        const displayName = isUserMessage ? getUserName() : name
                        const modelInfo = doc.createElement('span')
                        modelInfo.textContent = messageGenerationInfo?.model || (isUserMessage ? 'User' : 'AI')
                        let iconDataUrl = ''
                        try {
                            const iconAsset = isUserMessage
                                ? getUserIcon()
                                : DBState.db.characters[selIdState.selId].image
                            const iconSrc = iconAsset ? await getFileSrc(iconAsset) : ''
                            if (iconSrc?.startsWith('data:')) iconDataUrl = iconSrc
                            else if (iconSrc && embeddableImageSource.test(iconSrc)) {
                                iconDataUrl = (await imageSourceToJpegDataUrl(iconSrc, 0.9)) ?? ''
                            }
                        } catch (error) {
                            console.error('Icon error:', error)
                        }

                        const html = `<div style="font-family: 'Segoe UI', Roboto, Arial, sans-serif; color: ${root.style.getPropertyValue('--risu-theme-maintext')}; line-height: 1.6; max-width: 600px; margin: 1rem auto; background: ${root.style.getPropertyValue('--risu-theme-lightbg')}; border-radius: 12px; overflow: hidden;">
<div style="padding: 20px;">
<div style="display: flex; flex-direction: column; align-items: center; margin-bottom: 1rem; text-align: center;">
    ${iconDataUrl ? `<img style="width: 80px; height: 80px; border-radius: 50%; border: 3px solid ${root.style.getPropertyValue('--risu-theme-darkborderc')}; margin-bottom: 0.75rem; object-fit: cover;" src="${iconDataUrl}" alt="profile">` : ''}
    <h3 style="color: ${root.style.getPropertyValue('--risu-theme-maintext')}; font-weight: 600; font-size: 1.5rem; margin: 0 0 0.5rem 0;">${displayName}</h3>
    ${!isUserMessage ? `<span style="display: inline-block; border-radius: 16px; font-size: 0.8rem; padding: 0.25rem 0.75rem; background: ${root.style.getPropertyValue('--risu-theme-darkbg')}; color: ${root.style.getPropertyValue('--risu-theme-maintext')}; border: 1px solid ${root.style.getPropertyValue('--risu-theme-darkborderc')};">${modelInfo.innerHTML}</span>` : ''}
</div>
<div style="border-top: 1px solid ${root.style.getPropertyValue('--risu-theme-darkborderc')}; padding-top: 1rem;">
    ${doc.body.innerHTML}
</div>
<div style="text-align: center; margin-top: 1rem; padding-top: 0.75rem; border-top: 1px solid ${root.style.getPropertyValue('--risu-theme-darkborderc')};">
    <span style="font-size: 0.75rem; color: ${root.style.getPropertyValue('--risu-theme-subtext')}; opacity: 0.7;">From ${PRODUCT_NAME}</span>
</div>
</div>
</div>`

                        await window.navigator.clipboard.write([
                            new ClipboardItem({
                                'text/plain': new Blob([msgDisplay], { type: 'text/plain' }),
                                'text/html': new Blob([html], { type: 'text/html' }),
                            }),
                        ])
                        notifyInfo(language.copied)
                        return
                    } catch {
                        alertClear()
                    }
                }
                try {
                    await writeSystemClipboard(msgDisplay)
                    setStatusMessage(language.copied)
                } catch (error) {
                    notifyError(error)
                }
            }}
        >
            <CopyIcon />
            {#if showNames}
                <span>{language.copy}</span>
            {/if}
        </ChatAdaptiveAction>
    {/if}
{/snippet}

{#snippet ttsButton(showNames: boolean)}
    {#if idx > -1 && DBState.db.ttsEnabled && DBState.db.characters[selIdState.selId].ttsPresetId}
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
            onclick={rm}
        >
            <TrashIcon />

            {#if showNames}
                <span>{language.delete}</span>
            {/if}
        </ChatAdaptiveAction>
    {/if}
{/snippet}

{#snippet translationButton(showNames = false)}
    {#if DBState.db.translator !== '' && !blankMessage}
        <IconButton
            size="lg"
            expanded={showNames}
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
            {#if showNames}
                <span class="ml-1">{cancelTranslationRequest ? language.cancel : language.translate}</span>
            {/if}
        </IconButton>
    {/if}
    {#if idx > -1}
        <IconButton
            size="lg"
            expanded={showNames}
            active={currentTextEditActive}
            activeColor="primary"
            className={'button-icon-edit ' + translationDisabledClasses}
            disabled={controlDisabled.edit}
            aria-label={translated && DBState.db.translatorType === 'llm' ? language.editTranslation : language.edit}
            onclick={toggleCurrentTextEdit}
            {@attach contextAction(editOppositeText)}
        >
            <SquarePenIcon />

            {#if showNames}
                <span class="ml-1">{language.edit}</span>
            {/if}
        </IconButton>
    {/if}
{/snippet}

{#snippet rerolls()}
    {#if (rerollIcon || altGreeting) && role !== 'user'}
        <fieldset class="contents" disabled={controlDisabled.swipe}>
            {#if altGreeting}
                <IconButton size="lg" className="button-icon-unreroll" onclick={() => changeSwipe(unReroll)}>
                    <ArrowLeftIcon />
                </IconButton>
                <span class="flex items-center text-xs text-subtext shrink overflow-hidden whitespace-nowrap min-w-0">
                    {currentPage}/{totalPages}
                </span>
                <IconButton size="lg" className="button-icon-reroll" onclick={() => changeSwipe(onReroll)}>
                    <ArrowRightIcon />
                </IconButton>
            {:else}
                <IconButton
                    size="lg"
                    className="button-icon-unreroll"
                    onclick={async () => {
                        if (swipeNavigationOnly) {
                            if (totalPages > 1) changeSwipe(unReroll)
                        } else if (totalPages <= 1) {
                            if (!DBState.db.confirmReroll || (await alertConfirm(language.rerollConfirm))) onReroll()
                        } else {
                            changeSwipe(unReroll)
                        }
                    }}
                >
                    <ArrowLeftIcon />
                </IconButton>
                <span class="flex items-center text-xs text-subtext shrink overflow-hidden whitespace-nowrap min-w-0">
                    {currentPage}/{totalPages}
                </span>
                <IconButton
                    size="lg"
                    className="button-icon-reroll"
                    onclick={async () => {
                        if (swipeNavigationOnly) {
                            if (totalPages > 1) changeSwipe(onNextSwipe)
                        } else if (totalPages <= 1) {
                            if (!DBState.db.confirmReroll || (await alertConfirm(language.rerollConfirm))) onReroll()
                        } else {
                            changeSwipe(onNextSwipe)
                        }
                    }}
                >
                    <ArrowRightIcon />
                </IconButton>
                {#if !swipeNavigationOnly}
                    <IconButton
                        size="lg"
                        className="button-icon-reroll"
                        onclick={async () => {
                            if (!DBState.db.confirmReroll || (await alertConfirm(language.rerollConfirm))) onReroll()
                        }}
                    >
                        <RefreshCcwIcon />
                    </IconButton>
                {/if}
            {/if}
        </fieldset>
    {/if}
{/snippet}

{#snippet minorMenuItems()}
    {#if idx > -1}
        {#if isImageGeneration}
            <DropdownMenuItem
                disabled={generationOwned || addingImageGenerationAsset}
                onSelect={addImageGenerationAsset}
                {@attach contextAction(addChatImagesToAssets)}
            >
                <ImagePlusIcon />
                <span>{language.addInlayImageToAssets}</span>
            </DropdownMenuItem>
        {:else}
            <DropdownMenuItem disabled={generationOwned} onSelect={toggleMessageRole}>
                <ArrowLeftRightIcon />
                <span>{language.changeMessageRole}</span>
            </DropdownMenuItem>
        {/if}

        <DropdownMenuItem
            disabled={generationOwned}
            class={isBookmarked ? 'button-icon-bookmark text-primary' : 'button-icon-bookmark'}
            onSelect={toggleBookmark}
        >
            <BookmarkIcon />
            <span>{language.bookmark.singular}</span>
        </DropdownMenuItem>

        <DropdownMenuItem
            disabled={generationOwned}
            onSelect={async () => {
                const currentChat =
                    DBState.db.characters[selIdState.selId].chats[getChatPage(DBState.db.characters[selIdState.selId])]

                if (DBState.db.createFolderOnBranch && !currentChat.folderId) {
                    const folderId = createEntityId()
                    DBState.db.characters[selIdState.selId].chatFolders ??= []
                    DBState.db.characters[selIdState.selId].chatFolders.unshift({
                        id: folderId,
                        name: `Branches of ${currentChat.name}`,
                        folded: false,
                    })
                    currentChat.folderId = folderId
                }

                const currentMessage = currentChat.message[idx]
                try {
                    await createPersistedChatCopy(
                        DBState.db.characters[selIdState.selId],
                        currentChat,
                        'Branch',
                        newChat => {
                            newChat.message = newChat.message.slice(0, idx + 1)
                            newChat.message.push({
                                role: 'char',
                                data:
                                    '{{specialcomment::branchedfrom::' +
                                    currentChat.id +
                                    '::' +
                                    currentChat.name +
                                    '::' +
                                    currentMessage.chatId +
                                    '::}}',
                                isComment: true,
                                disabled: true,
                                chatId: createEntityId(),
                            })
                        },
                    )
                } catch (error) {
                    alertError(error)
                }
            }}
        >
            <SplitIcon />
            <span>{language.branch}</span>
        </DropdownMenuItem>

        <DropdownMenuItem
            disabled={generationOwned}
            onSelect={() => {
                const currentMessage =
                    DBState.db.characters[selIdState.selId].chats[getChatPage(DBState.db.characters[selIdState.selId])]
                        .message[idx]
                DBState.db.characters[selIdState.selId].chats[
                    getChatPage(DBState.db.characters[selIdState.selId])
                ].message[idx].disabled = !currentMessage.disabled
            }}
        >
            {#if disabled === true}
                <MessageSquarePlusIcon />
            {:else}
                <MessageSquareOffIcon />
            {/if}
            <span>{disabled === true ? language.enableMessage : language.disableMessage}</span>
        </DropdownMenuItem>

        <DropdownMenuItem
            disabled={generationOwned}
            onSelect={() => {
                const currentMessage =
                    DBState.db.characters[selIdState.selId].chats[getChatPage(DBState.db.characters[selIdState.selId])]
                        .message[idx]
                DBState.db.characters[selIdState.selId].chats[
                    getChatPage(DBState.db.characters[selIdState.selId])
                ].message[idx].disabled = currentMessage.disabled === 'allBefore' ? false : 'allBefore'
            }}
        >
            <ScissorsIcon />
            <span>{language.disableAbove}</span>
            <DropdownMenuHelp text={language.disableAboveHelp} />
        </DropdownMenuItem>
    {/if}
{/snippet}

{#snippet senderIcon(options: { styleFix?: string } = {})}
    {#if !blankMessage && !uiState.hideIcon && !hideSender}
        {#await img}
            <div
                class="shadow-lg bg-button rounded-md"
                style={options?.styleFix ??
                    `height:${(DBState.db.iconsize * 3.5) / 100}rem;width:${(DBState.db.iconsize * 3.5) / 100}rem;min-width:${(DBState.db.iconsize * 3.5) / 100}rem`}
            ></div>
        {:then m}
            {#if !m}
                <AvatarFallback
                    className="shadow-lg rounded-md"
                    style={options?.styleFix ??
                        `height:${(DBState.db.iconsize * 3.5) / 100}rem;width:${(DBState.db.iconsize * 3.5) / 100}rem;min-width:${(DBState.db.iconsize * 3.5) / 100}rem`}
                    iconSize={DBState.db.iconsize * 0.3}
                />
            {:else if largePortrait}
                <div
                    class="shadow-lg bg-subtext rounded-md"
                    style={m +
                        (options?.styleFix ??
                            `height:${(DBState.db.iconsize * 3.5) / 100 / 0.75}rem;width:${(DBState.db.iconsize * 3.5) / 100}rem;min-width:${(DBState.db.iconsize * 3.5) / 100}rem`)}
                ></div>
            {:else}
                <div
                    class="shadow-lg bg-subtext rounded-md"
                    style={m +
                        (options?.styleFix ??
                            `height:${(DBState.db.iconsize * 3.5) / 100}rem;width:${(DBState.db.iconsize * 3.5) / 100}rem;min-width:${(DBState.db.iconsize * 3.5) / 100}rem`)}
                ></div>
            {/if}
        {/await}
    {/if}
{/snippet}

{#snippet renderGuiHtmlPart(dom: HTMLElement)}
    {#if dom.tagName === 'IMG'}
        <img class={dom.getAttribute('class') ?? ''} alt="" style={dom.getAttribute('style') ?? ''} />
    {:else if dom.tagName === 'A'}
        <a
            target="_blank"
            rel="noreferrer"
            href={dom.getAttribute('href') && dom.getAttribute('href').startsWith('https')
                ? dom.getAttribute('href')
                : ''}
            class={dom.getAttribute('class') ?? ''}
            style={dom.getAttribute('style') ?? ''}
        >
            {@render renderChilds(dom)}
        </a>
    {:else if dom.tagName === 'SPAN'}
        <span class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </span>
    {:else if dom.tagName === 'DIV'}
        <div class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </div>
    {:else if dom.tagName === 'P'}
        <p class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </p>
    {:else if dom.tagName === 'H1'}
        <h1 class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </h1>
    {:else if dom.tagName === 'H2'}
        <h2 class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </h2>
    {:else if dom.tagName === 'H3'}
        <h3 class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </h3>
    {:else if dom.tagName === 'H4'}
        <h4 class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </h4>
    {:else if dom.tagName === 'H5'}
        <h5 class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </h5>
    {:else if dom.tagName === 'H6'}
        <h6 class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </h6>
    {:else if dom.tagName === 'UL'}
        <ul class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </ul>
    {:else if dom.tagName === 'OL'}
        <ol class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </ol>
    {:else if dom.tagName === 'LI'}
        <li class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </li>
    {:else if dom.tagName === 'TABLE'}
        <table class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </table>
    {:else if dom.tagName === 'TR'}
        <tr class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </tr>
    {:else if dom.tagName === 'TD'}
        <td class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </td>
    {:else if dom.tagName === 'TH'}
        <th class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </th>
    {:else if dom.tagName === 'HR'}
        <hr class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''} />
    {:else if dom.tagName === 'BR'}
        <br class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''} />
    {:else if dom.tagName === 'CODE'}
        <code class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </code>
    {:else if dom.tagName === 'PRE'}
        <pre class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </pre>
    {:else if dom.tagName === 'BLOCKQUOTE'}
        <blockquote class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </blockquote>
    {:else if dom.tagName === 'EM'}
        <em class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </em>
    {:else if dom.tagName === 'STRONG'}
        <strong class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </strong>
    {:else if dom.tagName === 'U'}
        <u class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </u>
    {:else if dom.tagName === 'DEL'}
        <del class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </del>
    {:else if dom.tagName === 'BUTTON'}
        <button class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </button>
    {:else if dom.tagName === 'RISUTEXTBOX'}
        {@render textBox()}
    {:else if dom.tagName === 'RISUICON'}
        {@render senderIcon()}
    {:else if dom.tagName === 'RISUBUTTONS'}
        {@render iconButtons()}
    {:else if dom.tagName === 'RISUGENINFO'}
        {@render genInfo()}
    {:else if dom.tagName === 'STYLE'}
        <svelte:element this={'style'}>
            {dom.innerHTML}
        </svelte:element>
    {:else}
        <div class={dom.getAttribute('class') ?? ''} style={dom.getAttribute('style') ?? ''}>
            {@render renderChilds(dom)}
        </div>
    {/if}
{/snippet}

{#snippet renderChilds(dom: HTMLElement)}
    {#each dom.childNodes as node}
        {#if node.nodeType === Node.TEXT_NODE}
            {node.textContent}
        {:else if node.nodeType === Node.ELEMENT_NODE}
            {@render renderGuiHtmlPart(node as HTMLElement)}
        {/if}
    {/each}
{/snippet}

{#if disabled === true}
    <div class="w-full border-t-2 border-dashed border-primary"></div>
{/if}
{#if DBState.db.theme === ''}
    <div
        class="flex max-w-full justify-center risu-chat"
        bind:this={partialEditRoot}
        data-chat-index={idx}
        data-chat-id={DBState.db.characters?.[selIdState.selId]?.chats?.[
            getChatPage(DBState.db.characters?.[selIdState.selId])
        ]?.message?.[idx]?.chatId ?? ''}
        data-partial-edit-disabled={controlDisabled.partialEdit}
        data-partial-edit-translated={translated && DBState.db.translatorType === 'llm'}
        data-partial-edit-bilingual={translated && showTranslationSource}
        onclickcapture={handleButtonTriggerWithin}
        onsubmitcapture={handleFormSubmitWithin}
    >
        <div
            class="text-maintext grow max-w-full sm:px-4"
            class:py-2={isBranchedFromComment}
            class:py-4={!isBranchedFromComment}
        >
            {#if !blankMessage}
                <div
                    class="chat-message-shell flex flex-col w-full min-w-0 {chatWidthClass} mx-auto bg-lightbg sm:rounded-lg md:[--chat-shell-inline-padding:2rem]"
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
                <div class="flex flex-col w-full min-w-0 {chatWidthClass} mx-auto px-4 sm:px-8">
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
    </div>
{:else}
    <div
        class="flex max-w-full justify-center risu-chat"
        bind:this={partialEditRoot}
        data-chat-index={idx}
        data-chat-id={DBState.db.characters?.[selIdState.selId]?.chats?.[
            getChatPage(DBState.db.characters?.[selIdState.selId])
        ]?.message?.[idx]?.chatId ?? ''}
        data-partial-edit-disabled={controlDisabled.partialEdit}
        data-partial-edit-translated={translated && DBState.db.translatorType === 'llm'}
        data-partial-edit-bilingual={translated && showTranslationSource}
        onclickcapture={handleButtonTriggerWithin}
        onsubmitcapture={handleFormSubmitWithin}
    >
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
                        {#if DBState.db.characters?.[selIdState.selId]?.chats?.[getChatPage(DBState.db.characters?.[selIdState.selId])]?.message?.[idx]?.time}
                            <span class="text-xs text-subtext mt-1 block">
                                {new Intl.DateTimeFormat(undefined, {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                    second: '2-digit',
                                    month: '2-digit',
                                    day: '2-digit',
                                    hour12: false,
                                }).format(
                                    DBState.db.characters[selIdState.selId].chats[
                                        getChatPage(DBState.db.characters[selIdState.selId])
                                    ].message[idx].time,
                                )}
                            </span>
                        {/if}
                    </div>
                    {#if role === 'user'}
                        {@render senderIcon()}
                    {/if}
                </div>
            {:else if DBState.db.theme === 'customHTML' && !blankMessage && renderedGuiHtml}
                {@render renderGuiHtmlPart(renderedGuiHtml)}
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
    </div>
{/if}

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

    .chat-toolbar-is-stuck .chat-toolbar-floating-card::before {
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
