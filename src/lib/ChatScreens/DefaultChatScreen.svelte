<script lang="ts">
    import { getChatBoundPersona } from 'src/ts/chatBindingState'

    import { getChatPage } from 'src/ts/storage/chatSelection.svelte'
    import { selectedFirstMessage } from 'src/ts/process/selectedFirstMessage'
    import { deleteMessages, deleteSwipeWithUndo, editMessageWithUndo } from 'src/ts/chatUndo'

    import {
        ChevronUpIcon,
        ChevronDownIcon,
        ChevronsUpIcon,
        ChevronsDownIcon,
        DatabaseIcon,
        ImagePlusIcon,
        LanguagesIcon,
        MenuIcon,
        MicOffIcon,
        PackageIcon,
        RefreshCcwIcon,
        SendIcon,
        XIcon,
        BrainIcon,
        ArrowDownIcon,
        WandSparklesIcon,
        CompassIcon,
        ClipboardListIcon,
    } from '@lucide/svelte'
    import { openKeiClipboardPicker, keiClipboardEnabled } from 'src/ts/clipboard/keiClipboard.svelte'
    import { onPopupEditorRequest } from 'src/ts/gui/editableField'
    import * as DropdownMenu from '../UI/components/dropdown-menu'
    import IconButtonGroup from '../UI/components/IconButtonGroup.svelte'
    import {
        createSimpleCharacter,
        ScrollToMessageStore,
        clearMessageScrollRequest,
        additionalChatMenu,
        additionalFloatingActionButtons,
        chatPanelStore,
        selIdState,
        overlayState,
        uiState,
    } from '../../ts/stores.svelte'
    import { onDestroy, tick, untrack } from 'svelte'
    import type { Attachment } from 'svelte/attachments'
    import { autoSizeTextarea } from 'src/ts/gui/autoSizeTextarea.svelte'
    import Chat from './Chat.svelte'
    import { getAdditionalChatLoadPages, getInitialChatLoadPages } from 'src/ts/chatLoadPages'
    import {
        loadTogglesFromChat,
        type Chat as ChatData,
        type Message,
        type character,
    } from '../../ts/storage/database.svelte'
    import { ensureMessageId } from 'src/ts/storage/messageIdentity'
    import { DBState, invalidateChatMessageRender, showPopupEditor } from 'src/ts/stores.svelte'
    import { getCharImage } from '../../ts/characters'
    import { chatProcessState, recoverRevenantGenerationsForChat, sendChat } from '../../ts/process/index.svelte'
    import { shouldSuppressGenerationErrorModal } from '../../ts/process/generationErrorPresentation'
    import {
        chatHydrationFailures,
        chatHydrationKey,
        chatPreviews,
        ensureChatHydrated,
        flushDirtyChatToServer,
    } from '../../ts/storage/chatStorage'
    import { createFrameScheduler, sleep } from '../../ts/util'
    import { floorCssLengthToPhysicalPixel } from 'src/ts/gui/physicalPixel'
    import { language } from '../../lang'
    import { recoverAuxiliaryTranslationJobs } from '../../ts/translator/translator'
    import { alertError, notifyError } from '../../ts/alert.svelte'
    import { playNotificationSound } from '../../ts/notificationSound'
    import { isMobile } from 'src/ts/platform'
    import { processScript } from 'src/ts/process/scripts'
    import CreatorQuote from './CreatorQuote.svelte'
    import { stopTTS } from 'src/ts/process/tts'
    import MainMenu from '../UI/MainMenu.svelte'
    import {
        CHAT_HISTORY_LOAD_THRESHOLD,
        createChatScrollController,
        isChatNearBottom,
        type ChatScrollController,
    } from './chatScroll'
    import { aiLawApplies, chatFoldedState, chatFoldedStateMessageIndex } from 'src/ts/globalApi.svelte'
    import { isRevenantGenerationLocallyObserved } from 'src/ts/process/revenant/transport'
    import { listRecoverableAuxiliaryGenerations } from 'src/ts/process/revenant/auxiliary'
    import type { RevenantRerollSnapshot } from 'src/ts/process/revenant'
    import {
        applyCancelledRerollSession,
        prepareChatReroll,
        shouldRetainRerollProjectionForCanonical,
        type ActiveRerollSession,
        type PreparedChatReroll,
    } from 'src/ts/process/revenant/chatGeneration'
    import { runTrigger } from 'src/ts/process/triggers'
    import { hasLuaTrigger, preloadLuaRuntime } from 'src/ts/process/scriptings'
    import { createEntityId } from 'src/ts/id'
    import { processMultiCommand } from 'src/ts/process/command'
    import { runAutomaticRerolls, type AutomaticRerollResult } from 'src/ts/process/automaticReroll'
    import { postChatFile } from 'src/ts/process/files/multisend'
    import {
        getInlayAsset,
        getInlayAssetUrl,
        getInlayExplorerItemsBatch,
        getInlayMeta,
        type InlayExplorerItem,
    } from 'src/ts/process/files/inlays'
    import { getFirstInlayId, canonicalizeInlayTokens, INLAY_VIEWER_ID_ATTRIBUTE } from 'src/ts/util/inlayTokens'
    import { loadChatDraft, scheduleSaveChatDraft, flushChatDraft, removeChatDraft } from 'src/ts/storage/chatDraft'
    import {
        getLocalRevenantWorkflow,
        beginImageGenerationWorkflow,
        finishRevenantWorkflow,
        getActiveRevenantWorkflow,
        subscribeRevenantWorkflowSyncReady,
        subscribeRevenantWorkflowUpdates,
    } from 'src/ts/process/revenant/workflow'
    import { observeRevenantImageGenerationWorkflow } from 'src/ts/process/revenant/workflow/imageWorkflow'
    import {
        beginGenerationMessageProjection,
        updateRevenantAuxiliaryRecoveryStatus,
    } from 'src/ts/process/revenant/recovery'

    import Chats from './Chats.svelte'
    import PartialEditManager from './PartialEditManager.svelte'
    import Button from '../UI/components/Button.svelte'
    import Alert from '../UI/components/Alert.svelte'
    import PluginDefinedIcon from '../Others/PluginDefinedIcon.svelte'
    import Portal from '../UI/components/overlay/Portal.svelte'
    import ImageGenerationDialog from './ImageGenerationDialog.svelte'
    import TranslationDialog from './TranslationDialog.svelte'
    import OnboardingDialog from '../Others/OnboardingDialog.svelte'
    import { getActiveOnboarding } from 'src/ts/onboarding'
    import { getCurrentImageGenerationPreset } from 'src/ts/imageGeneration/presets'
    import { navigateToRequestStatusChat } from 'src/ts/status/requestStatusNavigation'
    import { HIDE_ALL_IMAGES_LINK_ATTRIBUTE, replaceBrokenChatImage } from 'src/ts/parser/imageNotice'
    import { isChatImagePreloadingEnabled } from 'src/ts/parser/chatImagePreload'
    import { preloadInlayAssets } from 'src/ts/parser/inlayRender'
    import AssetViewerActions from '../UI/components/AssetViewerActions.svelte'
    import FullscreenImageViewer from '../UI/components/FullscreenImageViewer.svelte'
    import InlayViewerMetadata from '../UI/components/InlayViewerMetadata.svelte'
    import { copyInlayReference, downloadInlayAsset } from 'src/lib/UI/inlayViewerActions'
    import {
        collectChatInlayViewerEntries,
        isEmptyChatInlayMessage,
        removeChatInlayOccurrence,
        type ChatInlayViewerEntry,
    } from './chatInlayViewer'

    function shouldSendOnEnter(e: KeyboardEvent): boolean {
        const mode = isMobile ? DBState.db.sendKeyMobile : DBState.db.sendKeyPC
        // Extra modifiers must keep Enter available for inserting a newline.
        switch (mode) {
            case 'enter':
                return !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey
            case 'ctrl-enter':
                return (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey
            case 'shift-enter':
                return e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey
            default:
                return false
        }
    }

    interface Props {
        openModuleList?: boolean
        openChatList?: boolean
        customStyle?: string
        portalTarget?: HTMLElement | null
    }

    let messageInput: string = $state('')
    let openMenu = $state(false)
    let imageGenerationOpen = $state(false)
    let translationOpen = $state(false)
    let onboardingOpen = $state(false)
    let imageRerollingTarget = $state.raw<{ roomId: string; messageId: string } | null>(null)
    let loadPages = $state(getInitialChatLoadPages(DBState.db))
    let fileInput: string[] = $state([])
    let showNewMessageButton = $state(false)
    let showScrollNav = $state(false)
    let scrollNavTimer: ReturnType<typeof setTimeout> | null = null
    let chatsInstance: ReturnType<typeof Chats> | undefined = $state()
    let chatScreenRoot: HTMLDivElement | null = $state(null)
    let composerHeight = $state(0)
    let composerToolbarOffset = $state(0)
    let fixedComposerLeft = $state(0)
    let fixedComposerWidth = $state(0)
    let chatScrollController: ChatScrollController | null = null
    let isScrollingToMessage = $state(false)
    let historyLoadToken: symbol | null = null
    let historyInlayPreload: {
        roomKey: string
        loadPages: number
        promise: Promise<void>
    } | null = null
    let {
        openModuleList = $bindable(false),
        openChatList = $bindable(false),
        customStyle = '',
        portalTarget,
    }: Props = $props()
    let currentCharacter = $derived(DBState.db.characters[selIdState.selId])
    let currentChatSlot = $derived(currentCharacter?.chats[getChatPage(currentCharacter)])
    let currentChatReady = $derived(!!currentChatSlot && !currentChatSlot._placeholder)
    // Placeholder chats have no body yet, so their onboardingDone state is unknown.
    let activeOnboarding = $derived(currentChatReady ? getActiveOnboarding(currentCharacter) : null)
    let currentChatHydrationFailure = $derived(
        currentCharacter?.chaId && currentChatSlot?.id
            ? chatHydrationFailures.get(chatHydrationKey(currentCharacter.chaId, currentChatSlot.id))
            : undefined,
    )
    let currentChat = $derived(currentChatReady ? currentChatSlot.message : [])
    // Fetch the Lua runtime alongside the chat instead of after its first message renders.
    $effect(() => {
        if (currentCharacter && hasLuaTrigger(currentCharacter, currentChatSlot)) preloadLuaRuntime()
    })
    let currentChatPreview = $derived(
        !currentChatReady && currentCharacter?.chaId && currentChatSlot?.id
            ? chatPreviews.get(chatHydrationKey(currentCharacter.chaId, currentChatSlot.id))
            : undefined,
    )
    let currentChatFmIndex = $derived.by(() => {
        const index = currentChatReady ? (currentChatSlot.fmIndex ?? -1) : -1
        return Number.isInteger(index) && index >= 0 && index < (currentCharacter?.alternateGreetings.length ?? 0)
            ? index
            : -1
    })
    let loadPagesRoomKey = $state('')
    let currentChatRoomKey = $derived(
        `${selIdState.selId}:${currentCharacter ? getChatPage(currentCharacter) : -1}:${currentChatSlot?.id ?? ''}`,
    )
    let currentRoomHasImageReroll = $derived(imageRerollingTarget?.roomId === currentChatSlot?.id)
    let inlayViewerOpen = $state(false)
    let inlayViewerEntries: ChatInlayViewerEntry[] = $state([])
    let inlayViewerItems: Record<string, InlayExplorerItem> = $state({})
    let inlayViewerIndex = $state(-1)
    let inlayViewerRoomKey = $state('')
    let inlayViewerRequest = 0
    let inlayViewerDeleting = false
    let currentInlayViewerEntry = $derived(inlayViewerEntries[inlayViewerIndex] ?? null)
    let inlayViewerId = $derived(currentInlayViewerEntry?.id ?? '')
    let currentInlayViewerItem = $derived(inlayViewerItems[inlayViewerId] ?? null)
    let inlayViewerSrc = $derived(inlayViewerId ? getInlayAssetUrl(inlayViewerId) : '')

    function getDisplayedFirstMessage(): string {
        if (!currentCharacter) return ''
        return selectedFirstMessage(currentCharacter, currentChatFmIndex)
    }

    function collectCurrentRoomInlayEntries(): ChatInlayViewerEntry[] {
        return collectChatInlayViewerEntries(getDisplayedFirstMessage(), currentChat)
    }

    function refreshInlayViewerEntries(fallbackIndex: number): ChatInlayViewerEntry | null {
        const imageEntries = collectCurrentRoomInlayEntries().filter(
            entry => (inlayViewerItems[entry.id]?.type ?? 'image') === 'image',
        )
        if (imageEntries.length === 0) {
            closeInlayViewer()
            return null
        }
        inlayViewerEntries = imageEntries
        inlayViewerIndex = Math.min(Math.max(0, fallbackIndex), imageEntries.length - 1)
        return imageEntries[inlayViewerIndex] ?? null
    }

    async function loadInlayViewerEntries(target: ChatInlayViewerEntry | null, fallbackIndex = 0) {
        const request = ++inlayViewerRequest
        const roomKey = currentChatRoomKey
        const roomEntries = collectCurrentRoomInlayEntries()
        const roomIds = [...new Set([...roomEntries.map(entry => entry.id), ...(target ? [target.id] : [])])]
        const indexOfTarget = (entries: ChatInlayViewerEntry[]) =>
            target
                ? entries.findIndex(
                      entry =>
                          entry.id === target.id &&
                          entry.messageIndex === target.messageIndex &&
                          entry.occurrence === target.occurrence,
                  )
                : -1
        try {
            const items = await getInlayExplorerItemsBatch(roomIds)
            if (request !== inlayViewerRequest || roomKey !== currentChatRoomKey) return
            const imageEntries = roomEntries.filter(entry => items[entry.id]?.type === 'image')
            const targetIndex = indexOfTarget(imageEntries)
            inlayViewerItems = items
            // A stale render's image stays open alone instead of jumping to another.
            if (target && targetIndex < 0) return
            if (imageEntries.length === 0) {
                closeInlayViewer()
                return
            }
            inlayViewerEntries = imageEntries
            inlayViewerIndex =
                targetIndex >= 0 ? targetIndex : Math.min(Math.max(0, fallbackIndex), imageEntries.length - 1)
        } catch (error) {
            console.warn('[InlayViewer] Failed to resolve room assets', error)
            const targetIndex = indexOfTarget(roomEntries)
            if (request === inlayViewerRequest && roomKey === currentChatRoomKey && (!target || targetIndex >= 0)) {
                inlayViewerEntries = roomEntries
                inlayViewerIndex =
                    targetIndex >= 0 ? targetIndex : Math.min(Math.max(0, fallbackIndex), roomEntries.length - 1)
            }
        }
    }

    function openInlayViewer(target: ChatInlayViewerEntry) {
        inlayViewerEntries = [target]
        inlayViewerIndex = 0
        inlayViewerRoomKey = currentChatRoomKey
        inlayViewerOpen = true
        void loadInlayViewerEntries(target)
    }

    function getInlayViewerTarget(event: Event): ChatInlayViewerEntry | null {
        const target = event.target
        if (!(target instanceof HTMLImageElement)) return null
        const container = target.closest<HTMLElement>(`[${INLAY_VIEWER_ID_ATTRIBUTE}]`)
        const chat = target.closest<HTMLElement>('[data-chat-index]')
        const id = container?.getAttribute(INLAY_VIEWER_ID_ATTRIBUTE)
        const messageIndex = Number(chat?.dataset.chatIndex)
        if (!container || !id || !Number.isInteger(messageIndex)) return null
        const matchingContainers = Array.from(
            chat?.querySelectorAll<HTMLElement>(`[${INLAY_VIEWER_ID_ATTRIBUTE}]`) ?? [],
        ).filter(element => element.getAttribute(INLAY_VIEWER_ID_ATTRIBUTE) === id)
        const occurrence = matchingContainers.indexOf(container)
        if (occurrence < 0) return null
        return { id, messageIndex, occurrence }
    }

    function handleChatScreenClick(event: MouseEvent) {
        if (event.target instanceof Element && event.target.closest(`[${HIDE_ALL_IMAGES_LINK_ATTRIBUTE}]`)) {
            event.preventDefault()
            event.stopPropagation()
            void import('src/ts/setting/searchIndex').then(({ openSettingItem }) =>
                openSettingItem('display.hideAllImages'),
            )
            return
        }
        handleInlayViewerClick(event)
    }

    function handleChatImageError(event: Event) {
        const target = event.target
        if (!(target instanceof HTMLImageElement) || !target.closest('[data-chat-index]')) return
        // ChatBody owns bare asset names until it marks them unmatched with noimage.
        if (!target.hasAttribute('noimage') && !/^([a-z][a-z\d+.-]*:|\/)/i.test(target.getAttribute('src') ?? ''))
            return
        replaceBrokenChatImage(target)
    }

    function handleInlayViewerClick(event: MouseEvent) {
        const target = getInlayViewerTarget(event)
        if (!target) return
        event.preventDefault()
        event.stopPropagation()
        openInlayViewer(target)
    }

    function handleInlayViewerKeydown(event: KeyboardEvent) {
        if (event.key !== 'Enter' && event.key !== ' ') return
        const target = getInlayViewerTarget(event)
        if (!target) return
        event.preventDefault()
        event.stopPropagation()
        openInlayViewer(target)
    }

    function closeInlayViewer() {
        inlayViewerRequest += 1
        inlayViewerOpen = false
        inlayViewerEntries = []
        inlayViewerItems = {}
        inlayViewerIndex = -1
        inlayViewerRoomKey = ''
    }

    function moveInlayViewer(direction: -1 | 1) {
        const nextIndex = inlayViewerIndex + direction
        if (nextIndex < 0 || nextIndex >= inlayViewerEntries.length) return
        inlayViewerIndex = nextIndex
    }

    async function copyCurrentInlayReference() {
        if (!inlayViewerId) return
        await copyInlayReference(inlayViewerId)
    }

    async function downloadCurrentInlay() {
        const item = currentInlayViewerItem
        if (!item) return
        await downloadInlayAsset(item.id)
    }

    async function deleteCurrentInlayReference() {
        const entry = currentInlayViewerEntry
        if (!entry || entry.messageIndex < 0 || inlayViewerDeleting) return
        inlayViewerDeleting = true
        const deletedViewerIndex = inlayViewerIndex
        try {
            const message = currentChatSlot?.message?.[entry.messageIndex]
            if (!message) return
            const next = removeChatInlayOccurrence(message.data, entry)
            // A stale render's image has no token; going on could delete the message.
            if (next === message.data) return
            if (!isEmptyChatInlayMessage(next)) {
                editMessageWithUndo(currentCharacter, currentChatSlot, message, next)
                invalidateChatMessageRender(entry.messageIndex)
            } else if (deleteSwipeWithUndo(currentCharacter, currentChatSlot, message)) {
                invalidateSwipeMessage(message, entry.messageIndex)
            } else {
                deleteMessages(currentCharacter, currentChatSlot, entry.messageIndex)
            }
            const nextEntry = refreshInlayViewerEntries(deletedViewerIndex)
            if (nextEntry) {
                await loadInlayViewerEntries(nextEntry, inlayViewerIndex)
            }
        } finally {
            inlayViewerDeleting = false
        }
    }

    $effect(() => {
        if (inlayViewerOpen && inlayViewerRoomKey !== currentChatRoomKey) closeInlayViewer()
    })

    const trackComposerMetrics: Attachment<HTMLElement> = node => {
        const update = () => {
            composerHeight = node.getBoundingClientRect().height
            composerToolbarOffset = floorCssLengthToPhysicalPixel(composerHeight, globalThis.devicePixelRatio)
        }
        const scheduler = createFrameScheduler(update)
        const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(scheduler.schedule)
        resizeObserver?.observe(node)
        window.addEventListener('resize', scheduler.schedule)
        untrack(update)

        return () => {
            resizeObserver?.disconnect()
            window.removeEventListener('resize', scheduler.schedule)
            scheduler.cancel()
        }
    }

    const trackFixedComposerBounds =
        (enabled: boolean): Attachment<HTMLElement> =>
        node => {
            if (!enabled) return
            const update = () => {
                const bounds = node.getBoundingClientRect()
                if (bounds.left !== fixedComposerLeft) fixedComposerLeft = bounds.left
                if (bounds.width !== fixedComposerWidth) fixedComposerWidth = bounds.width
            }
            const scheduler = createFrameScheduler(update)
            let resizeObserver: ResizeObserver | null = null
            if (typeof ResizeObserver === 'undefined') {
                window.addEventListener('resize', scheduler.schedule)
            } else {
                const observedWidths = new WeakMap<Element, number>()
                resizeObserver = new ResizeObserver(entries => {
                    let horizontalLayoutChanged = false
                    for (const entry of entries) {
                        const width = entry.borderBoxSize[0]?.inlineSize ?? entry.contentRect.width
                        if (observedWidths.get(entry.target) !== width) {
                            observedWidths.set(entry.target, width)
                            horizontalLayoutChanged = true
                        }
                    }
                    if (horizontalLayoutChanged) scheduler.schedule()
                })
                for (let current: Element | null = node; current; current = current.parentElement) {
                    observedWidths.set(current, current.getBoundingClientRect().width)
                    resizeObserver.observe(current)
                }
            }
            untrack(update)

            return () => {
                resizeObserver?.disconnect()
                window.removeEventListener('resize', scheduler.schedule)
                scheduler.cancel()
            }
        }

    function getLastActiveMessage() {
        return currentChat.findLast(message => !message.isComment && !message.disabled)
    }

    async function rerollGeneratedImage(message: Message) {
        if (
            imageRerollingTarget ||
            message.kind !== 'imageGeneration' ||
            currentCharacter?.type !== 'character' ||
            !currentChatSlot?.id
        )
            return
        if (!getCurrentImageGenerationPreset(DBState.db).settings.sdProvider) {
            notifyError(language.imageProviderNotConfigured)
            return
        }

        const character = currentCharacter
        const chat = currentChatSlot
        const messageId = message.chatId ?? createEntityId()
        message.chatId = messageId
        imageRerollingTarget = { roomId: chat.id, messageId }
        try {
            const inlayId = getFirstInlayId(message.data)
            const prompt = inlayId ? (await getInlayMeta(inlayId))?.imageGeneration : undefined
            if (!prompt) {
                notifyError(language.imageGenerationPromptNotFound)
                return
            }
            const workflow = await beginImageGenerationWorkflow({
                characterId: character.chaId,
                roomId: chat.id,
                prompt: prompt.prompt,
                negativePrompt: prompt.negativePrompt,
                preset: prompt.preset,
                label: getCurrentImageGenerationPreset(DBState.db).name,
                projection: 'reroll',
                messageId,
            })
            await observeRevenantImageGenerationWorkflow(workflow, () => {
                if (!navigateToRequestStatusChat(messageId, character.chaId))
                    navigateToRequestStatusChat(chat.id, character.chaId)
            })
            await tick()
            const isLastActiveMessage =
                chat.message.findLast(item => !item.isComment && !item.disabled)?.chatId === messageId
            if (currentChatSlot?.id === chat.id && isLastActiveMessage) scrollToBottom()
        } catch (error) {
            notifyError(`${error}`)
        } finally {
            if (imageRerollingTarget?.messageId === messageId) imageRerollingTarget = null
        }
    }

    $effect(() => {
        void currentChatRoomKey
        const container = chatScreenRoot
        if (!container) return
        const controller = createChatScrollController(container)
        chatScrollController = controller
        return () => {
            if (chatScrollController === controller) chatScrollController = null
            controller.destroy()
        }
    })

    // Reset history depth per room to avoid mounting the next room's entire history.
    $effect.pre(() => {
        if (loadPagesRoomKey === currentChatRoomKey) return
        loadPagesRoomKey = currentChatRoomKey
        loadPages = getInitialChatLoadPages(DBState.db)
        historyLoadToken = null
        historyInlayPreload = null
    })

    let currentRevenantWorkflow = $derived(getLocalRevenantWorkflow(currentCharacter?.chaId, currentChatSlot?.id))
    let workflowCancellationIds = $state.raw<string[]>([])
    let workflowCancelInFlight = $derived(
        !!currentRevenantWorkflow && workflowCancellationIds.includes(currentRevenantWorkflow.workflowId),
    )
    interface ForegroundGenerationContext {
        abortController: AbortController
        detachController: AbortController
        abortRequested: boolean
        workflowId?: string
        rerollSession?: ActiveRerollSession
        origin: {
            characterId: string
            roomId: string
        }
    }
    const failedGenerationAttempt = (): AutomaticRerollResult => ({
        generated: false,
        toolExecuted: false,
        detached: false,
    })

    let foregroundGenerationContexts = $state.raw<ForegroundGenerationContext[]>([])
    let currentRoomForegroundGeneration = $derived(
        foregroundGenerationContexts.find(
            context =>
                context.origin.characterId === currentCharacter?.chaId && context.origin.roomId === currentChatSlot?.id,
        ),
    )
    let currentRoomOwnsForegroundGeneration = $derived(!!currentRoomForegroundGeneration)
    let currentRoomHasMainGeneration = $derived(currentRoomOwnsForegroundGeneration || !!currentRevenantWorkflow)

    onDestroy(() => {
        // Unmount can precede the selection change; detach any remaining observers.
        for (const context of foregroundGenerationContexts) {
            context.detachController.abort()
        }
    })

    // Room switches detach observation, leaving durable work alive; abortController handles cancellation.
    $effect(() => {
        const characterId = currentCharacter?.chaId
        const roomId = currentChatSlot?.id
        for (const context of foregroundGenerationContexts) {
            if (context.origin.characterId !== characterId || context.origin.roomId !== roomId) {
                context.detachController.abort()
            }
        }
    })

    $effect(() => {
        const characterId = currentCharacter?.chaId
        const roomId = currentChatSlot?.id
        if (!characterId || !roomId) return
        const refresh = () => {
            void getActiveRevenantWorkflow(characterId, roomId).catch(error =>
                console.warn('[GenerationWorkflow] Active refresh failed:', error),
            )
        }
        refresh()
        const unsubscribeUpdates = subscribeRevenantWorkflowUpdates(event => {
            if (event.characterId === characterId && event.roomId === roomId) refresh()
        })
        const unsubscribeSyncReady = subscribeRevenantWorkflowSyncReady(refresh)
        return () => {
            unsubscribeUpdates()
            unsubscribeSyncReady()
        }
    })

    let draftChaId = $derived(currentCharacter?.chaId ?? '')
    let draftChatId = $derived(currentChatSlot?.id ?? '')
    let draftLoading = $state(false)

    function persistDraftNow() {
        flushChatDraft(draftChaId, draftChatId, { m: messageInput })
    }

    $effect(() => {
        const chaId = draftChaId
        const chatId = draftChatId
        if (!chaId || !chatId) return
        untrack(() => {
            messageInput = ''
            draftLoading = true
        })
        let active = true
        ;(async () => {
            const draft = await loadChatDraft(chaId, chatId)
            if (!active) return
            untrack(() => {
                // Don't clobber text the user began typing during the load.
                if (draft && messageInput === '') {
                    messageInput = draft.m
                }
                draftLoading = false
            })
        })()
        return () => {
            active = false
            flushChatDraft(chaId, chatId, {
                m: untrack(() => messageInput),
            })
        }
    })

    // Wait for initial load so saving cannot overwrite the stored draft.
    $effect(() => {
        const chaId = draftChaId
        const chatId = draftChatId
        const m = messageInput
        if (!chaId || !chatId || draftLoading) return
        scheduleSaveChatDraft(chaId, chatId, { m })
    })

    // Flush on tab hide and page teardown, which can bypass component cleanup.
    $effect(() => {
        const onHide = () => {
            if (document.visibilityState === 'hidden') persistDraftNow()
        }
        const onPageHide = () => persistDraftNow()
        document.addEventListener('visibilitychange', onHide)
        window.addEventListener('pagehide', onPageHide)
        return () => {
            document.removeEventListener('visibilitychange', onHide)
            window.removeEventListener('pagehide', onPageHide)
        }
    })

    async function ensureActiveChatReady(selectedChar = selIdState.selId, roomId?: string): Promise<ChatData | null> {
        const char = DBState.db.characters[selectedChar]
        if (!char) return null
        const chatPage = roomId ? char.chats.findIndex(chat => chat?.id === roomId) : getChatPage(char)
        if (chatPage < 0) return null
        const chat = char.chats[chatPage]
        if (!chat) return null
        if (!chat._placeholder) return chat
        return await ensureChatHydrated(char, chatPage)
    }

    async function retryCurrentChatLoad(): Promise<void> {
        const characterIndex = selIdState.selId
        const character = DBState.db.characters[characterIndex]
        const roomId = character?.chats[getChatPage(character)]?.id
        const characterId = character?.chaId
        if (!characterId || !roomId) return

        try {
            const chat = await ensureActiveChatReady(characterIndex, roomId)
            const activeCharacter = DBState.db.characters[selIdState.selId]
            if (
                chat &&
                selIdState.selId === characterIndex &&
                activeCharacter?.chaId === characterId &&
                activeCharacter.chats[getChatPage(activeCharacter)]?.id === roomId
            ) {
                loadTogglesFromChat(chat)
            }
        } catch {
            // The failed load keeps the retry message visible.
        }
    }

    // Recover server-owned work in the target chat if its mobile tab disappears during output scripts.
    $effect(() => {
        const selectedChar = selIdState.selId
        const char = DBState.db.characters[selectedChar]
        const chatId = char?.chats?.[getChatPage(char)]?.id
        if (!char?.chaId || !chatId) return
        let recoveryInFlight = false
        let recoveryRequested = false
        const recover = () => {
            if (recoveryInFlight) {
                recoveryRequested = true
                return
            }
            recoveryInFlight = true
            recoveryRequested = false
            void ensureActiveChatReady(selectedChar, chatId)
                .then(async chat => {
                    if (!chat) return
                    const detachedTranslationJobs = await listRecoverableAuxiliaryGenerations()
                        .then(jobs =>
                            jobs.filter(
                                job =>
                                    job.jobType === 'translate' &&
                                    job.characterId === char.chaId &&
                                    job.roomId === chat.id &&
                                    !isRevenantGenerationLocallyObserved(job.jobId),
                            ),
                        )
                        .catch(error => {
                            console.warn('[GenerationJob] Translation recovery list unavailable:', error)
                            return []
                        })
                    detachedTranslationJobs.forEach(job => updateRevenantAuxiliaryRecoveryStatus(job, chat.id))
                    const [recoveredTranslations, recoveredOther] = await Promise.all([
                        detachedTranslationJobs.length > 0
                            ? recoverAuxiliaryTranslationJobs(
                                  false,
                                  {
                                      characterId: char.chaId,
                                      roomId: chat.id,
                                  },
                                  job => updateRevenantAuxiliaryRecoveryStatus(job, chat.id),
                              )
                            : Promise.resolve(0),
                        recoverRevenantGenerationsForChat(char, chat, {
                            onDeferredRecovered: recovered => {
                                if (recovered > 0) {
                                    playNotificationSound(DBState.db.messageSound, DBState.db.messageSoundVolume)
                                }
                            },
                        }),
                    ])
                    if (recoveredTranslations + recoveredOther === 0) return

                    if (recoveredOther > 0) {
                        playNotificationSound(DBState.db.messageSound, DBState.db.messageSoundVolume)
                    } else if (recoveredTranslations > 0) {
                        playNotificationSound(DBState.db.translateSound, DBState.db.translateSoundVolume)
                    }
                })
                .catch(error => {
                    console.error('[GenerationJob] Failed to recover pending chat work:', error)
                })
                .finally(() => {
                    recoveryInFlight = false
                    if (recoveryRequested) recover()
                })
        }
        recover()
        const onOnline = () => recover()
        const unsubscribeWorkflowUpdates = subscribeRevenantWorkflowUpdates(event => {
            if (event.characterId === char.chaId && event.roomId === chatId) recover()
        })
        const unsubscribeSyncReady = subscribeRevenantWorkflowSyncReady(recover)
        window.addEventListener('online', onOnline)
        return () => {
            unsubscribeWorkflowUpdates()
            unsubscribeSyncReady()
            window.removeEventListener('online', onOnline)
        }
    })

    function scrollToBottom() {
        chatsInstance?.scrollToLatestMessage()
    }

    function getChatScrollController() {
        return chatScrollController
    }

    function bumpScrollNav() {
        showScrollNav = true
        if (scrollNavTimer) clearTimeout(scrollNavTimer)
        scrollNavTimer = setTimeout(() => {
            showScrollNav = false
        }, 1500)
    }

    function scrollToLoadedTop() {
        chatScrollController?.scrollToEdge('top', 'smooth')
    }

    function scrollToLoadedBottom() {
        chatScrollController?.scrollToEdge('bottom', 'smooth')
    }

    function navigateMessage(direction: 'prev' | 'next') {
        chatScrollController?.navigateMessage(direction)
    }

    async function loadMoreHistory() {
        if (historyLoadToken || currentChat.length <= loadPages) return
        const loadToken = Symbol('history-load')
        historyLoadToken = loadToken
        try {
            const roomKey = currentChatRoomKey
            const previousLoadPages = loadPages
            await preloadNextHistoryPage()
            if (currentChatRoomKey !== roomKey || loadPages !== previousLoadPages) return

            const release = chatScrollController?.preserveViewportPosition({ followLayout: true })
            try {
                loadPages = Math.min(currentChat.length, loadPages + getAdditionalChatLoadPages(DBState.db))
                // Wait twice for message wrappers and child layouts to mount.
                await tick()
                await tick()
            } finally {
                release?.()
            }
        } finally {
            if (historyLoadToken === loadToken) historyLoadToken = null
        }
    }

    function getLoadedHistoryRange(pageCount: number): { start: number; end: number } {
        const foldedIndex = chatFoldedStateMessageIndex.index
        if (foldedIndex === -1) {
            return {
                start: Math.max(0, currentChat.length - pageCount),
                end: currentChat.length,
            }
        }

        return {
            start: Math.max(0, foldedIndex - pageCount),
            end: Math.min(currentChat.length, foldedIndex + 1),
        }
    }

    function getHistoryInlaySources(start: number, end: number): string[] {
        const sources: string[] = []
        for (let index = start; index < end; index += 1) {
            const message = currentChat[index]
            const source = message?.recoveryDisplayData ?? message?.data
            if (typeof source === 'string') sources.push(source)
        }
        return sources
    }

    function preloadNextHistoryPage(): Promise<void> {
        if (!isChatImagePreloadingEnabled()) return Promise.resolve()
        const roomKey = currentChatRoomKey
        const previousLoadPages = loadPages
        if (historyInlayPreload?.roomKey === roomKey && historyInlayPreload.loadPages === previousLoadPages) {
            return historyInlayPreload.promise
        }

        const { start: currentStart } = getLoadedHistoryRange(previousLoadPages)
        const nextStart = Math.max(0, currentStart - getAdditionalChatLoadPages(DBState.db))
        const promise = preloadInlayAssets(getHistoryInlaySources(nextStart, currentStart))
        historyInlayPreload = { roomKey, loadPages: previousLoadPages, promise }
        return promise
    }
    $effect(() => {
        if (ScrollToMessageStore.value !== -1) {
            const requestedIndex = ScrollToMessageStore.value
            const exact = ScrollToMessageStore.exact
            const targetCharacterId = ScrollToMessageStore.targetCharacterId
            const targetChatId = ScrollToMessageStore.targetChatId
            const targetMessageId = ScrollToMessageStore.targetMessageId

            // Keep the request pending through stale room renders and lazy hydration.
            if (targetCharacterId && currentCharacter?.chaId !== targetCharacterId) return
            if (targetChatId && currentChatSlot?.id !== targetChatId) return
            if (!currentChatReady) return

            const index = targetMessageId
                ? currentChat.findIndex(message => message?.chatId === targetMessageId)
                : requestedIndex
            clearMessageScrollRequest()
            if (index < 0) return

            void (async () => {
                // Let history reset and wrappers mount before controller polling starts.
                await tick()
                await tick()
                if (targetCharacterId && currentCharacter?.chaId !== targetCharacterId) return
                if (targetChatId && currentChatSlot?.id !== targetChatId) return
                await scrollToMessage(index, exact)
            })()
        }
    })

    async function scrollToMessage(index: number, skipLoadingVeil = false) {
        // Request-status jumps skip the loading veil; bookmark/history navigation uses it.
        if (!skipLoadingVeil) isScrollingToMessage = true
        try {
            const totalMessages = currentChat.length
            const neededLoadPages = totalMessages - index + 5

            if (loadPages < neededLoadPages) {
                loadPages = neededLoadPages
                await tick()
            }

            let element: Element | null = null
            for (let i = 0; i < 50; i++) {
                element = chatScreenRoot?.querySelector(`[data-chat-index="${index}"]`) ?? null
                if (element && chatScrollController) break
                await sleep(100)
            }
            // Keep the target pinned through late image loads.
            if (element && chatScrollController) {
                chatScrollController.scrollToElement(element as HTMLElement, {
                    behavior: 'instant',
                    followLayout: true,
                })
            }
        } finally {
            if (!skipLoadingVeil) isScrollingToMessage = false
        }
    }

    async function send() {
        const selectedChar = selIdState.selId
        if (currentRoomHasMainGeneration || !currentChatReady) {
            return
        }

        const generationCharacter = DBState.db.characters[selectedChar]
        const generationChat = generationCharacter?.chats[getChatPage(generationCharacter)]
        if (!generationCharacter?.chaId || !generationChat?.id) return
        const generationTarget = {
            characterId: generationCharacter.chaId,
            roomId: generationChat.id,
        }
        // Snapshot input before awaiting so room switches cannot send or erase another room's draft.
        let submittedMessageInput = messageInput
        const submittedFiles = [...fileInput]
        messageInput = ''
        fileInput = []
        removeChatDraft(generationTarget.characterId, generationTarget.roomId)
        const foregroundContext = beginForegroundGeneration(generationTarget)
        let foregroundHandedOff = false

        try {
            const activeChat = await ensureActiveChatReady(selectedChar, generationTarget.roomId)
            if (!activeChat) return

            let cha = activeChat.message

            if (submittedMessageInput.startsWith('/')) {
                const commandProcessed = await processMultiCommand(submittedMessageInput)
                if (commandProcessed !== false) {
                    return
                }
            }

            if (submittedFiles.length > 0) {
                for (const file of submittedFiles) {
                    submittedMessageInput += `{{inlayed::${file}}}`
                }
            }

            if (submittedMessageInput === '') {
                if (cha.length === 0 || cha[cha.length - 1].role !== 'user') {
                    if (DBState.db.useSayNothing) {
                        cha.push(
                            ensureMessageId({
                                role: 'user',
                                data: '*says nothing*',
                                name: null,
                            }),
                        )
                    }
                }
            } else {
                const char = DBState.db.characters[selectedChar]
                if (char.type === 'character') {
                    const triggerResult = await runTrigger(char, 'input', { chat: activeChat })
                    if (triggerResult) {
                        cha = triggerResult.chat.message
                    }

                    cha.push(
                        ensureMessageId({
                            role: 'user',
                            data: canonicalizeInlayTokens(
                                await processScript(char, submittedMessageInput, 'editinput'),
                            ),
                            time: Date.now(),
                            name: null,
                        }),
                    )
                } else {
                    cha.push(
                        ensureMessageId({
                            role: 'user',
                            data: canonicalizeInlayTokens(submittedMessageInput),
                            time: Date.now(),
                            name: null,
                        }),
                    )
                }
            }
            const targetChatIndex = DBState.db.characters[selectedChar].chats.findIndex(
                chat => chat?.id === generationTarget.roomId,
            )
            if (targetChatIndex === -1) return
            DBState.db.characters[selectedChar].chats[targetChatIndex].message = cha

            await tick()
            foregroundHandedOff = true
            const initialResult = await sendChatMain(undefined, generationTarget, foregroundContext)
            if (initialResult.generated && !initialResult.detached && !initialResult.toolExecuted) {
                await runAutomaticRerolls(DBState.db.genTime, () => reroll(undefined, true))
            }
        } finally {
            if (!foregroundHandedOff) {
                releaseForegroundGeneration(foregroundContext)
            }
        }
    }

    function openMessageInputPopupEditor() {
        showPopupEditor({
            value: messageInput,
            title: language.chatInputExpandTitle,
            mode: 'cbs',
            commitMode: 'debounce',
            hideCancel: true,
            submitKind: 'send',
            onCommit: nextValue => {
                messageInput = nextValue
            },
            onSubmit: nextValue => {
                messageInput = nextValue
                void send()
                return true
            },
        })
    }

    const willResend = $derived.by(() => {
        if (messageInput !== '' || fileInput.length > 0) return false
        const cha = DBState.db.characters[selIdState.selId]
        if (!cha) return false
        const msgs = cha.chats?.[getChatPage(cha)]?.message
        if (!msgs || msgs.length === 0) return false
        return msgs[msgs.length - 1].role === 'user'
    })

    function getLastCharMsg() {
        const msgs =
            DBState.db.characters[selIdState.selId]?.chats[getChatPage(DBState.db.characters[selIdState.selId])]
                ?.message
        if (!msgs || msgs.length === 0) return null
        for (let i = msgs.length - 1; i >= 0; i--) {
            if (msgs[i].role === 'char' && !msgs[i].isComment && !msgs[i].disabled) return msgs[i]
        }
        return null
    }

    function getSwipeTargetMsg(idx?: number) {
        const msgs =
            DBState.db.characters[selIdState.selId]?.chats[getChatPage(DBState.db.characters[selIdState.selId])]
                ?.message
        if (idx === undefined) return getLastCharMsg()
        if (!msgs?.[idx]) return null
        const msg = msgs[idx]
        if (!DBState.db.showPreviousChatSwipeButtons && msg.kind !== 'imageGeneration') return null
        if (msg.role !== 'char' || msg.isComment) return null
        return msg
    }

    function invalidateSwipeMessage(message: Message, idx?: number) {
        invalidateChatMessageRender(idx ?? currentChat.indexOf(message))
    }

    async function reroll(idx?: number, automatic = false): Promise<AutomaticRerollResult> {
        if (currentRoomHasMainGeneration || currentRoomHasImageReroll || !currentChatReady) {
            return failedGenerationAttempt()
        }
        const activeMessage = idx === undefined ? getLastActiveMessage() : currentChat[idx]
        if (activeMessage?.kind === 'imageGeneration') {
            await rerollGeneratedImage(activeMessage)
            return failedGenerationAttempt()
        }
        // Historical rerolls are image-only; text generation targets the latest active response.
        if (idx !== undefined) return failedGenerationAttempt()
        const selectedChar = selIdState.selId
        const rerollCharacter = DBState.db.characters[selectedChar]
        const rerollChat = rerollCharacter?.chats?.[getChatPage(rerollCharacter)]
        if (!rerollCharacter?.chaId || !rerollChat?.id) return failedGenerationAttempt()
        // Save the real edit before a reroll preview can enter autosave.
        await tick()
        try {
            await flushDirtyChatToServer(rerollCharacter.chaId, rerollChat)
        } catch (error) {
            alertError(error)
            return failedGenerationAttempt()
        }
        const generationTarget = {
            characterId: rerollCharacter.chaId,
            roomId: rerollChat.id,
        }
        const prepared = prepareChatReroll(rerollCharacter.chaId, rerollChat)
        if (!prepared) return failedGenerationAttempt()
        const messageChatId = createEntityId()
        openMenu = false
        const foregroundContext = beginForegroundGeneration(generationTarget)
        foregroundContext.rerollSession = prepared.session
        rerollChat.isStreaming = true
        rerollChat.message = prepared.generationMessages
        beginGenerationMessageProjection(rerollChat, {
            messageChatId,
            characterId: rerollCharacter.chaId,
            rerollSnapshot: prepared.rerollSnapshot,
        })
        const attempt = await sendChatMain(
            prepared.rerollSnapshot,
            generationTarget,
            foregroundContext,
            prepared.durableInputCommit,
            messageChatId,
            automatic,
        )

        // A user-triggered cancel keeps the partial reroll as the active swipe.
        if (!attempt.generated) {
            if (
                foregroundContext.abortRequested &&
                applyCancelledRerollSession(rerollChat, foregroundContext.rerollSession)
            ) {
                return { ...attempt, generated: false }
            }
            // Keep the placeholder until the server workflow's terminal materializer syncs.
            if (shouldRetainRerollProjectionForCanonical(foregroundContext)) {
                return attempt
            }
            const failedCharacter = DBState.db.characters.find(
                character => character?.chaId === generationTarget.characterId,
            )
            const failedChat = failedCharacter?.chats?.find(chat => chat?.id === generationTarget.roomId)
            if (failedChat) {
                failedChat.message = prepared.originalMessages
                failedChat.isStreaming = false
            }
            return attempt
        }
        return attempt
    }

    async function unReroll(idx?: number) {
        const lastMsg = getSwipeTargetMsg(idx)
        if (!lastMsg || !lastMsg.swipes || lastMsg.swipeId === undefined) return

        lastMsg.swipeId = lastMsg.swipeId <= 0 ? lastMsg.swipes.length - 1 : lastMsg.swipeId - 1
        lastMsg.data = lastMsg.swipes[lastMsg.swipeId]
        invalidateSwipeMessage(lastMsg, idx)
    }

    function nextSwipe(idx?: number) {
        const lastMsg = getSwipeTargetMsg(idx)
        if (!lastMsg || !lastMsg.swipes || lastMsg.swipeId === undefined) return

        lastMsg.swipeId = lastMsg.swipeId >= lastMsg.swipes.length - 1 ? 0 : lastMsg.swipeId + 1
        lastMsg.data = lastMsg.swipes[lastMsg.swipeId]
        invalidateSwipeMessage(lastMsg, idx)
    }

    function deleteSwipe(idx?: number) {
        const lastMsg = getSwipeTargetMsg(idx)
        if (!lastMsg || !deleteSwipeWithUndo(currentCharacter, currentChatSlot, lastMsg)) return
        invalidateSwipeMessage(lastMsg, idx)
    }

    function beginForegroundGeneration(origin: ForegroundGenerationContext['origin']): ForegroundGenerationContext {
        const context = {
            abortController: new AbortController(),
            detachController: new AbortController(),
            abortRequested: false,
            origin,
        }
        foregroundGenerationContexts = [...foregroundGenerationContexts, context]
        return context
    }

    function releaseForegroundGeneration(context: ForegroundGenerationContext) {
        foregroundGenerationContexts = foregroundGenerationContexts.filter(activeContext => activeContext !== context)
    }

    async function sendChatMain(
        rerollSnapshot?: RevenantRerollSnapshot,
        generationTarget?: ForegroundGenerationContext['origin'],
        preparedContext?: ForegroundGenerationContext,
        durableInputCommit?: PreparedChatReroll['durableInputCommit'],
        messageChatId?: string,
        automatic = false,
    ): Promise<AutomaticRerollResult> {
        const origin =
            generationTarget ??
            (currentCharacter?.chaId && currentChatSlot?.id
                ? {
                      characterId: currentCharacter.chaId,
                      roomId: currentChatSlot.id,
                  }
                : null)
        if (!origin) return failedGenerationAttempt()
        const foregroundContext = preparedContext ?? beginForegroundGeneration(origin)
        const detachController = foregroundContext.detachController
        let generated = false
        let detached = false
        let toolExecuted = false
        try {
            generated = await sendChat(-1, {
                signal: foregroundContext.abortController.signal,
                detachSignal: detachController.signal,
                onDetached: () => (detached = true),
                onWorkflowStarted: workflowId => {
                    foregroundContext.workflowId = workflowId
                },
                onMainRequestResult: result => {
                    toolExecuted ||= result.toolExecuted
                },
                suppressTts: automatic,
                rerollSnapshot,
                durableInputCommit,
                messageChatId,
                generationTarget: origin,
            })
        } catch (error) {
            if (!detached && !shouldSuppressGenerationErrorModal(error, foregroundContext.abortController.signal)) {
                console.error(error)
                alertError(error)
            }
        }
        if (!detached) chatProcessState.busy = false
        releaseForegroundGeneration(foregroundContext)
        if (!detached) {
            playNotificationSound(DBState.db.messageSound, DBState.db.messageSoundVolume)
        }
        // Retain detached generations so reroll cleanup leaves their branch in place.
        return {
            generated: detached ? true : generated,
            toolExecuted,
            detached,
        }
    }

    async function abortChat() {
        const foregroundContext = currentRoomForegroundGeneration
        if (foregroundContext) {
            foregroundContext.abortRequested = true
            foregroundContext.abortController.abort()
        }
        const workflow = currentRevenantWorkflow
        if (!workflow || workflowCancelInFlight) return
        workflowCancellationIds = [...workflowCancellationIds, workflow.workflowId]
        const workflowBelongsToCurrentChat =
            currentCharacter?.chaId === workflow.characterId && currentChatSlot?.id === workflow.roomId
        try {
            await finishRevenantWorkflow(workflow.workflowId, 'cancelled')
        } catch (error) {
            console.error('[GenerationWorkflow] Failed to cancel workflow:', error)
            alertError(error)
            if (workflowBelongsToCurrentChat) {
                void recoverRevenantGenerationsForChat(currentCharacter, currentChatSlot)
            }
        } finally {
            workflowCancellationIds = workflowCancellationIds.filter(workflowId => workflowId !== workflow.workflowId)
        }
    }

    const boundPersona = $derived(
        getChatBoundPersona(
            DBState.db,
            DBState.db.characters[selIdState.selId]?.chats?.[getChatPage(DBState.db.characters[selIdState.selId])],
        ),
    )

    let { userIconPortrait, currentUsername, userIcon } = $derived.by(() => {
        const persona = boundPersona
        if (persona) {
            return {
                currentUsername: persona.name,
                userIconPortrait: persona.largePortrait,
                userIcon: persona.icon,
            }
        }

        const selectedPersonaIndex = DBState.db.selectedPersona
        return {
            currentUsername: DBState.db.username,
            userIconPortrait: DBState.db.personas[selectedPersonaIndex].largePortrait,
            userIcon: DBState.db.personas[selectedPersonaIndex].icon,
        }
    })

    let inputHeight = $state('auto')
    let inputOverflow = $state(false)
    let inputEle: HTMLTextAreaElement = $state()

    let isStandardTheme = $derived(DBState.db.theme === '')
    let composerWidthClass = $derived(
        !isStandardTheme
            ? ''
            : DBState.db.standardChatWidth === 'full'
              ? 'max-w-full'
              : DBState.db.standardChatWidth === 'wide'
                ? 'max-w-6xl'
                : 'max-w-3xl',
    )
    let activePersonaName = $derived((boundPersona ?? DBState.db.personas[DBState.db.selectedPersona])?.name || 'User')

    function appendTranslationToMessageInput(translation: string) {
        const addition = messageInput ? `${messageInput.endsWith('\n') ? '' : '\n'}${translation}` : translation

        // Use one native edit transaction so Ctrl+Z removes the translation before earlier typing.
        inputEle.focus({ preventScroll: true })
        const end = inputEle.value.length
        inputEle.setSelectionRange(end, end)
        document.execCommand('insertText', false, addition)
    }

    autoSizeTextarea({
        element: () => inputEle,
        text: () => messageInput,
        maxHeight: () => Math.round((window.visualViewport?.height ?? window.innerHeight) * 0.6),
        onResize: (height, overflow) => {
            inputHeight = `${height}px`
            inputOverflow = overflow
        },
    })
</script>

<div
    class="w-full h-full relative"
    class:pocketrisu-standard-chat-surface={DBState.db.theme === '' && selIdState.selId >= 0}
    style={customStyle}
    style:--chat-fixed-composer-height={DBState.db.fixedChatTextarea ? `${composerToolbarOffset}px` : '0px'}
    {@attach trackFixedComposerBounds(DBState.db.fixedChatTextarea)}
>
    {#if currentCharacter?.type === 'character'}
        <ImageGenerationDialog bind:open={imageGenerationOpen} character={currentCharacter as character} />
    {/if}
    <TranslationDialog bind:open={translationOpen} onConfirm={appendTranslationToMessageInput} />
    {#if activeOnboarding}
        <OnboardingDialog bind:open={onboardingOpen} character={currentCharacter as character} chat={currentChatSlot} />
    {/if}

    {#if DBState.db.scrollButtonType !== 'off' && currentChat.length > 0}
        <Portal>
            <div
                class="chat-side-navigation risu-layer-sticky fixed right-3 flex flex-col rounded-lg bg-lightbg/70 backdrop-blur-sm border border-darkborderc border-opacity-30 shadow-lg overflow-hidden transition-opacity duration-300"
                class:opacity-0={!showScrollNav}
                class:pointer-events-none={!showScrollNav}
            >
                {#if DBState.db.scrollButtonType === 'four'}
                    <button
                        class="w-9 h-9 text-subtext risu-interactive-foreground hover:bg-darkbg/50 flex items-center justify-center transition-colors"
                        onclick={() => {
                            bumpScrollNav()
                            scrollToLoadedTop()
                        }}
                    >
                        <ChevronsUpIcon size={18} />
                    </button>
                    <div class="border-t border-darkborderc border-opacity-30"></div>
                {/if}
                <button
                    class="w-9 h-9 text-subtext risu-interactive-foreground hover:bg-darkbg/50 flex items-center justify-center transition-colors"
                    onclick={() => {
                        bumpScrollNav()
                        navigateMessage('prev')
                    }}
                >
                    <ChevronUpIcon size={18} />
                </button>
                <div class="border-t border-darkborderc border-opacity-30"></div>
                <button
                    class="w-9 h-9 text-subtext risu-interactive-foreground hover:bg-darkbg/50 flex items-center justify-center transition-colors"
                    onclick={() => {
                        bumpScrollNav()
                        navigateMessage('next')
                    }}
                >
                    <ChevronDownIcon size={18} />
                </button>
                {#if DBState.db.scrollButtonType === 'four'}
                    <div class="border-t border-darkborderc border-opacity-30"></div>
                    <button
                        class="w-9 h-9 text-subtext risu-interactive-foreground hover:bg-darkbg/50 flex items-center justify-center transition-colors"
                        onclick={() => {
                            bumpScrollNav()
                            scrollToLoadedBottom()
                        }}
                    >
                        <ChevronsDownIcon size={18} />
                    </button>
                {/if}
            </div>
        </Portal>
    {/if}

    {#if showNewMessageButton && DBState.db.newMessageButtonStyle !== 'off'}
        {#if DBState.db.newMessageButtonStyle === 'bottom-center' || !DBState.db.newMessageButtonStyle}
            <button
                class="risu-layer-chrome absolute bottom-16 left-1/2 -translate-x-1/2 bg-primary text-on-primary px-4 py-2 rounded-full shadow-lg flex items-center gap-2 risu-interactive-primary transition-colors"
                onclick={scrollToBottom}
            >
                <ArrowDownIcon size={16} />
                <span>{language.newMessage}</span>
            </button>
        {/if}

        {#if DBState.db.newMessageButtonStyle === 'bottom-right'}
            <button
                class="risu-layer-chrome absolute bottom-20 right-4 bg-primary text-on-primary px-4 py-2 rounded-full shadow-lg flex items-center gap-2 risu-interactive-primary transition-colors"
                onclick={scrollToBottom}
            >
                <ArrowDownIcon size={16} />
                <span>{language.newMessage}</span>
            </button>
        {/if}

        {#if DBState.db.newMessageButtonStyle === 'bottom-left'}
            <button
                class="risu-layer-chrome absolute bottom-20 left-4 bg-primary text-on-primary px-4 py-2 rounded-full shadow-lg flex items-center gap-2 risu-interactive-primary transition-colors"
                onclick={scrollToBottom}
            >
                <ArrowDownIcon size={16} />
                <span>{language.newMessage}</span>
            </button>
        {/if}

        {#if DBState.db.newMessageButtonStyle === 'floating-circle'}
            <button
                class="risu-layer-chrome absolute bottom-36 right-4 bg-primary text-on-primary w-12 h-12 rounded-full shadow-lg flex items-center justify-center risu-interactive-primary transition-colors"
                onclick={scrollToBottom}
                title={language.newMessage}
            >
                <ArrowDownIcon size={20} />
            </button>
        {/if}

        {#if DBState.db.newMessageButtonStyle === 'right-center'}
            <button
                class="risu-layer-chrome absolute top-1/2 right-2 -translate-y-1/2 bg-primary text-on-primary px-2 py-3 rounded-l-lg shadow-lg flex flex-col items-center gap-1 risu-interactive-primary transition-colors"
                onclick={scrollToBottom}
            >
                <ArrowDownIcon size={12} />
                <span class="text-xs writing-mode-vertical">{language.newMessage}</span>
            </button>
        {/if}

        {#if DBState.db.newMessageButtonStyle === 'top-bar'}
            <button
                class="risu-layer-chrome absolute top-2 left-1/2 -translate-x-1/2 bg-primary text-on-primary px-6 py-1.5 rounded-full shadow-lg flex items-center gap-2 risu-interactive-primary transition-colors text-sm"
                onclick={scrollToBottom}
            >
                <ArrowDownIcon size={12} />
                <span>{language.newMessage}</span>
            </button>
        {/if}
    {/if}
    {#if isScrollingToMessage}
        <div
            class="risu-layer-chrome absolute inset-0 flex items-center justify-center bg-themeblack/50 text-themewhite text-xl font-bold backdrop-blur-sm"
        >
            {language.loading}
        </div>
    {/if}
    {#if selIdState.selId < 0}
        <MainMenu />
    {:else if uiState.chatDeselected}
        <div class="h-full w-full flex items-center justify-center text-subtext">
            <span>{language.selectChatToView}</span>
        </div>
    {:else}
        {#snippet composerCluster()}
            <div
                class="{DBState.db.fixedChatTextarea
                    ? 'chat-composer-fixed-layer fixed risu-layer-composer pt-2 pb-2 bottom-0 bg-transparent'
                    : 'mt-2 mb-2'} w-full"
                class:chat-composer-sticky-backdrop={DBState.db.fixedChatTextarea &&
                    DBState.db.stickyChatToolbar &&
                    DBState.db.theme === ''}
                style:left={DBState.db.fixedChatTextarea ? `${fixedComposerLeft}px` : undefined}
                style:width={DBState.db.fixedChatTextarea ? `${fixedComposerWidth}px` : undefined}
                {@attach trackComposerMetrics}
            >
                <div class="mx-auto w-full {composerWidthClass} px-2">
                    <!-- Plugins locate the composer through div[class*="items-stretch"]. -->
                    <IconButtonGroup
                        size="lg"
                        className="risu-field-border risu-chat-composer-field items-end gap-1 rounded-3xl bg-lightbg px-2 py-1.5 plugin-compat-items-stretch"
                    >
                        <DropdownMenu.Root bind:open={openMenu}>
                            <DropdownMenu.Trigger>
                                {#snippet child({ props })}
                                    <button
                                        {...props}
                                        aria-label={language.menu}
                                        class="shrink-0 flex justify-center items-center w-9 h-9 rounded-full text-maintext risu-interactive-primary-soft transition-colors"
                                    >
                                        <MenuIcon />
                                    </button>
                                {/snippet}
                            </DropdownMenu.Trigger>
                            <DropdownMenu.Content side="top" align="start" class="min-w-48">
                                <IconButtonGroup size="sm" direction="vertical" className="w-full items-stretch">
                                    {#if DBState.db.ttsEnabled && DBState.db.characters[selIdState.selId].ttsPresetId}
                                        <DropdownMenu.Item onSelect={() => stopTTS()}>
                                            <MicOffIcon /><span>{language.ttsStop}</span>
                                        </DropdownMenu.Item>
                                    {/if}
                                    {#if DBState.db.showMenuChatList}
                                        <DropdownMenu.Item
                                            onSelect={() => {
                                                openChatList = true
                                            }}
                                        >
                                            <DatabaseIcon /><span>{language.chatList}</span>
                                        </DropdownMenu.Item>
                                    {/if}
                                    {#each additionalChatMenu as menu}
                                        <DropdownMenu.Item
                                            onSelect={() => {
                                                menu.callback()
                                            }}
                                        >
                                            <PluginDefinedIcon ico={menu} /><span>{menu.name}</span>
                                        </DropdownMenu.Item>
                                    {/each}
                                    {#if DBState.db.hypaV3}
                                        <DropdownMenu.Item
                                            onSelect={() => {
                                                overlayState.hypaV3ModalOpen = true
                                            }}
                                        >
                                            <BrainIcon /><span>{language.hypaMemoryV3Modal}</span>
                                        </DropdownMenu.Item>
                                    {/if}
                                    <DropdownMenu.Item
                                        data-file-picker
                                        onSelect={async () => {
                                            const results = await postChatFile(messageInput)
                                            if (!results) return
                                            for (const res of results) {
                                                if (res?.type === 'asset') {
                                                    fileInput.push(res.data)
                                                }
                                                if (res?.type === 'text') {
                                                    messageInput += `{{file::${res.name}::${res.data}}}`
                                                }
                                            }
                                        }}
                                    >
                                        <ImagePlusIcon /><span>{language.postFile}</span>
                                    </DropdownMenu.Item>
                                    {#if currentCharacter?.type === 'character'}
                                        <DropdownMenu.Item
                                            onSelect={() => {
                                                imageGenerationOpen = true
                                            }}
                                        >
                                            <WandSparklesIcon /><span>{language.imageGeneration}</span>
                                        </DropdownMenu.Item>
                                    {/if}
                                    <DropdownMenu.Item
                                        onSelect={() => {
                                            translationOpen = true
                                        }}
                                    >
                                        <LanguagesIcon /><span>{language.translate}</span>
                                    </DropdownMenu.Item>
                                    <DropdownMenu.Item
                                        onSelect={() => {
                                            DBState.db.characters[selIdState.selId].chats[
                                                getChatPage(DBState.db.characters[selIdState.selId])
                                            ].modules ??= []
                                            openModuleList = true
                                        }}
                                    >
                                        <PackageIcon /><span>{language.module.plural}</span>
                                    </DropdownMenu.Item>
                                    {#if activeOnboarding}
                                        <DropdownMenu.Item
                                            onSelect={() => {
                                                onboardingOpen = true
                                            }}
                                        >
                                            <CompassIcon /><span>{language.onboarding}</span>
                                        </DropdownMenu.Item>
                                    {/if}
                                    {#if keiClipboardEnabled()}
                                        <DropdownMenu.Item
                                            onSelect={() => {
                                                openKeiClipboardPicker(inputEle)
                                            }}
                                        >
                                            <ClipboardListIcon /><span>{language.keiClipboardHistory}</span>
                                        </DropdownMenu.Item>
                                    {/if}
                                    {#if DBState.db.sideMenuRerollButton}
                                        <DropdownMenu.Item
                                            onSelect={() => {
                                                reroll()
                                            }}
                                        >
                                            <RefreshCcwIcon /><span>{language.reroll}</span>
                                        </DropdownMenu.Item>
                                    {/if}
                                </IconButtonGroup>
                            </DropdownMenu.Content>
                        </DropdownMenu.Root>

                        <textarea
                            class="text-input-area outline-hidden text-maintext py-1.5 min-w-0 flex-1 bg-transparent input-text text-base resize-none overflow-x-hidden max-w-full"
                            class:overflow-y-auto={inputOverflow}
                            class:overflow-y-hidden={!inputOverflow}
                            placeholder={willResend
                                ? language.resendLastMessage
                                : language.enterMessageToPersona(activePersonaName)}
                            bind:value={messageInput}
                            bind:this={inputEle}
                            {@attach onPopupEditorRequest(openMessageInputPopupEditor)}
                            onkeydown={e => {
                                if (e.key.toLocaleLowerCase() === 'enter' && !e.isComposing) {
                                    if (shouldSendOnEnter(e)) {
                                        send()
                                        e.preventDefault()
                                    }
                                }
                                if (e.key.toLocaleLowerCase() === 'm' && e.ctrlKey) {
                                    reroll()
                                    e.preventDefault()
                                }
                            }}
                            onpaste={e => {
                                const items = e.clipboardData?.items
                                if (!items) {
                                    return
                                }
                                let canceled = false

                                for (const item of items) {
                                    if (item.kind === 'file' && item.type.startsWith('image')) {
                                        if (!canceled) {
                                            e.preventDefault()
                                            canceled = true
                                        }
                                        const file = item.getAsFile()
                                        if (file) {
                                            const reader = new FileReader()
                                            reader.onload = async e => {
                                                const buf = e.target?.result as ArrayBuffer
                                                const uint8 = new Uint8Array(buf)
                                                const results = await postChatFile({
                                                    name: file.name,
                                                    data: uint8,
                                                })
                                                if (!results) return
                                                for (const res of results) {
                                                    if (res?.type === 'asset') {
                                                        fileInput.push(res.data)
                                                    }
                                                    if (res?.type === 'text') {
                                                        messageInput += `{{file::${res.name}::${res.data}}}`
                                                    }
                                                }
                                            }
                                            reader.readAsArrayBuffer(file)
                                        }
                                    }
                                }
                            }}
                            onblur={persistDraftNow}
                            style:height={inputHeight}></textarea>

                        {#if currentRoomHasMainGeneration}
                            <button
                                aria-labelledby="cancel"
                                disabled={workflowCancelInFlight}
                                class="order-2 shrink-0 flex justify-center items-center w-9 h-9 rounded-full text-maintext risu-interactive-primary-soft transition-colors disabled:opacity-50"
                                onclick={abortChat}
                            >
                                <div class="loadmove chat-process-stage-{chatProcessState.stage}"></div>
                            </button>
                        {:else}
                            <button
                                onclick={send}
                                disabled={!currentChatReady}
                                aria-label={willResend ? language.reroll : language.send}
                                class="order-2 shrink-0 flex justify-center items-center w-9 h-9 rounded-full bg-primary text-on-primary hover:bg-primary/80 transition-colors button-icon-send disabled:opacity-50"
                            >
                                {#if willResend}
                                    <RefreshCcwIcon />
                                {:else}
                                    <SendIcon />
                                {/if}
                            </button>
                        {/if}
                    </IconButtonGroup>
                </div>
            </div>
            {#if fileInput.length > 0}
                <div class="flex items-center ml-4 flex-wrap p-2 m-2 border-darkborderc border rounded-md">
                    {#each fileInput as file, i}
                        {#await getInlayAsset(file) then inlayAsset}
                            <div class="relative">
                                {#if inlayAsset.type === 'image'}
                                    <img
                                        src={inlayAsset.data}
                                        alt="Inlay"
                                        class="max-w-48 max-h-48 border border-darkborderc"
                                    />
                                {:else if inlayAsset.type === 'video'}
                                    <video controls class="max-w-48 max-h-48 border border-darkborderc">
                                        <source src={inlayAsset.data} type="video/mp4" />
                                        <track kind="captions" />
                                        Your browser does not support the video tag.
                                    </video>
                                {:else if inlayAsset.type === 'audio'}
                                    <audio controls class="max-w-48 max-h-24 border border-darkborderc">
                                        <source src={inlayAsset.data} type="audio/mpeg" />
                                        Your browser does not support the audio tag.
                                    </audio>
                                {:else}
                                    <div class="max-w-24 max-h-24">{file}</div>
                                {/if}
                                <button
                                    class="absolute -right-1 -top-1 p-1 bg-darkbg text-maintext rounded-md transition-colors risu-interactive-danger"
                                    onclick={() => {
                                        fileInput.splice(i, 1)
                                    }}
                                >
                                    <XIcon size={18} />
                                </button>
                            </div>
                        {/await}
                    {/each}
                </div>
            {/if}
        {/snippet}

        <div
            class="h-full w-full flex flex-col overflow-y-auto overscroll-y-contain relative default-chat-screen"
            data-chat-scroll-root
            bind:this={chatScreenRoot}
            onclickcapture={handleChatScreenClick}
            onkeydowncapture={handleInlayViewerKeydown}
            onerrorcapture={handleChatImageError}
            class:pocketrisu-standard={DBState.db.theme === ''}
            class:no-chat-width-wide={DBState.db.theme === '' && DBState.db.standardChatWidth === 'wide'}
            class:no-chat-width-full={DBState.db.theme === '' && DBState.db.standardChatWidth === 'full'}
            onscroll={e => {
                if (DBState.db.scrollButtonType !== 'off') {
                    bumpScrollNav()
                }
                const chatTarget = e.currentTarget as HTMLElement
                const hasMoreHistory = currentChat.length > loadPages
                if (hasMoreHistory && chatTarget.scrollTop < chatTarget.clientHeight) {
                    void preloadNextHistoryPage()
                }
                if (hasMoreHistory && chatTarget.scrollTop < CHAT_HISTORY_LOAD_THRESHOLD) {
                    void loadMoreHistory()
                }
                if (isChatNearBottom(chatTarget.scrollTop, chatTarget.scrollHeight, chatTarget.clientHeight)) {
                    showNewMessageButton = false
                }
            }}
        >
            <div class="chat-scroll-phase" data-chat-scroll-phase aria-hidden="true"></div>

            {#if !currentChatReady && (currentChatHydrationFailure || !currentChatPreview)}
                {#if currentChatHydrationFailure}
                    <div class="w-full flex justify-center mb-12">
                        <Alert variant="destructive" className="w-full max-w-xl">
                            {currentChatHydrationFailure === 'missing'
                                ? language.errors.chatBodyMissing
                                : language.errors.chatLoadFailed}
                            {#snippet action()}
                                <Button size="sm" variant="outline" onclick={() => void retryCurrentChatLoad()}>
                                    {language.errors.chatLoadRetry}
                                </Button>
                            {/snippet}
                        </Alert>
                    </div>
                {:else}
                    <div class="w-full flex justify-center text-subtext italic mb-12">
                        {language.loadingChatData}
                    </div>
                {/if}
            {:else}
                {#if currentChatReady}
                    {#if chatFoldedStateMessageIndex.index !== -1}
                        <button class="w-full flex justify-center max-w-full p-4">
                            <Button
                                className="max-w-xl w-full"
                                onclick={() => {
                                    loadPages += chatFoldedStateMessageIndex.index + 1
                                    chatFoldedState.data = null
                                }}
                            >
                                {language.loadMore}
                            </Button>
                        </button>
                    {/if}

                    {#if chatScreenRoot && (DBState.db.enableBlockPartialEdit || DBState.db.enableDragPartialEdit)}
                        <PartialEditManager
                            screenRoot={chatScreenRoot}
                            messages={currentChat}
                            characterIndex={selIdState.selId}
                            chatPage={getChatPage(currentCharacter)}
                            chatId={currentChatSlot?.id ?? null}
                            blockEditEnabled={DBState.db.enableBlockPartialEdit}
                            dragEditEnabled={DBState.db.enableDragPartialEdit}
                            getScrollController={getChatScrollController}
                        />
                    {/if}

                    {#if currentChat.length <= loadPages}
                        {#if activeOnboarding && !currentChatSlot.onboardingDone}
                            <div class="mx-4 my-2 flex justify-center">
                                <Alert className="w-full max-w-xl">
                                    {#snippet icon()}<CompassIcon />{/snippet}
                                    {#snippet title()}{language.onboardingAvailable}{/snippet}
                                    {language.onboardingAvailableDesc}
                                    {#snippet action()}
                                        <Button
                                            size="sm"
                                            variant="primary"
                                            onclick={() => {
                                                onboardingOpen = true
                                            }}
                                        >
                                            {language.onboardingStart}
                                        </Button>
                                    {/snippet}
                                </Alert>
                            </div>
                        {/if}
                        {#if aiLawApplies() && DBState.db.characters[selIdState.selId].chats[getChatPage(DBState.db.characters[selIdState.selId])].message.length === 0}
                            <div
                                class="generated-by-ai-disclaimer ml-auto mr-auto mt-4 text-subtext italic max-w-2/3 wrap-break-word text-center"
                            >
                                {language.generatedByAIDisclaimer}
                            </div>
                        {/if}
                        {#if !DBState.db.characters[selIdState.selId].removedQuotes && DBState.db.characters[selIdState.selId].creatorNotes.length >= 2}
                            <CreatorQuote
                                quote={DBState.db.characters[selIdState.selId].creatorNotes}
                                onRemove={() => {
                                    const cha = DBState.db.characters[selIdState.selId]
                                    cha.removedQuotes = true
                                    DBState.db.characters[selIdState.selId] = cha
                                }}
                            />
                        {/if}
                        <Chat
                            character={createSimpleCharacter(DBState.db.characters[selIdState.selId])}
                            name={DBState.db.characters[selIdState.selId].name}
                            message={selectedFirstMessage(currentCharacter, currentChatFmIndex)}
                            role="char"
                            img={getCharImage(DBState.db.characters[selIdState.selId].image, 'css')}
                            idx={-1}
                            totalLength={currentChat.length}
                            altGreeting={DBState.db.characters[selIdState.selId].alternateGreetings.length > 0 &&
                                (DBState.db.characters[selIdState.selId].chats[
                                    getChatPage(DBState.db.characters[selIdState.selId])
                                ].message.length === 0 ||
                                    DBState.db.showPreviousChatSwipeButtons)}
                            disabled={DBState.db.characters[selIdState.selId].chats[
                                getChatPage(DBState.db.characters[selIdState.selId])
                            ].firstMessageDisabled === true}
                            largePortrait={DBState.db.characters[selIdState.selId].largePortrait}
                            firstMessage={true}
                            onReroll={() => {
                                if (!currentChatReady) return
                                currentChatSlot.fmIndex =
                                    currentChatFmIndex >= currentCharacter.alternateGreetings.length - 1
                                        ? -1
                                        : currentChatFmIndex + 1
                            }}
                            unReroll={() => {
                                if (!currentChatReady) return
                                currentChatSlot.fmIndex =
                                    currentChatFmIndex === -1
                                        ? currentCharacter.alternateGreetings.length - 1
                                        : currentChatFmIndex - 1
                            }}
                            currentPage={currentChatFmIndex + 2}
                            totalPages={DBState.db.characters[selIdState.selId].alternateGreetings.length + 1}
                            renderCacheKey={`${currentChatRoomKey}:first-message`}
                            translationRecoveryScope={currentCharacter.chaId && currentChatSlot?.id
                                ? { characterId: currentCharacter.chaId, roomId: currentChatSlot.id }
                                : null}
                            translationRecoveryTarget={null}
                        />
                    {/if}
                {/if}

                <Chats
                    bind:this={chatsInstance}
                    getScrollController={getChatScrollController}
                    messages={currentChatPreview?.messages ?? currentChat}
                    messageIndexOffset={currentChatPreview?.offset ?? 0}
                    {loadPages}
                    onReroll={reroll}
                    onNextSwipe={nextSwipe}
                    onDeleteSwipe={deleteSwipe}
                    {unReroll}
                    {currentCharacter}
                    {currentUsername}
                    {userIcon}
                    chatRoomId={currentChatSlot?.id ?? ''}
                    roomIsStreaming={currentChatSlot?.isStreaming ?? false}
                    roomIsResponding={currentRoomHasMainGeneration}
                    imageRerollingMessageId={imageRerollingTarget?.roomId === currentChatSlot?.id
                        ? imageRerollingTarget.messageId
                        : null}
                    {userIconPortrait}
                    bind:hasNewUnreadMessage={showNewMessageButton}
                />
            {/if}

            {#if chatPanelStore.length > 0}
                <div class="mx-4 my-2 flex flex-col gap-2">
                    {#each chatPanelStore as panel (panel.id)}
                        <section
                            class={`rounded-md border border-darkborderc bg-darkbg/80 p-3 text-maintext ${panel.className ?? ''}`}
                            data-plugin-chat-panel={panel.id}
                        >
                            {@html panel.html}
                        </section>
                    {/each}
                </div>
            {/if}

            {#if DBState.db.fixedChatTextarea}
                <div class="w-full shrink-0" style:height={`${composerHeight}px`} aria-hidden="true"></div>
            {:else}
                {@render composerCluster()}
            {/if}

            <div class="chat-scroll-anchor" data-chat-scroll-anchor aria-hidden="true"></div>
        </div>

        {#if DBState.db.fixedChatTextarea}
            <Portal target={portalTarget ?? undefined}>
                {@render composerCluster()}
            </Portal>
        {/if}
    {/if}
</div>

{#if additionalFloatingActionButtons.length > 0 || activeOnboarding?.floatingButton}
    <Portal target={portalTarget ?? undefined}>
        <div class="risu-layer-chrome fixed top-4 right-4 flex flex-col gap-3">
            {#if activeOnboarding?.floatingButton}
                <button
                    class="bg-primary text-on-primary px-4 py-2 rounded-full shadow-lg flex items-center gap-2 risu-interactive-primary transition-colors"
                    title={language.onboarding}
                    aria-label={language.onboarding}
                    onclick={() => {
                        onboardingOpen = true
                    }}
                >
                    <CompassIcon size={20} />
                </button>
            {/if}
            {#each additionalFloatingActionButtons as button}
                <button
                    class="bg-primary text-on-primary px-4 py-2 rounded-full shadow-lg flex items-center gap-2 risu-interactive-primary transition-colors"
                    onclick={() => {
                        button.callback()
                    }}
                >
                    <PluginDefinedIcon ico={button} />
                </button>
            {/each}
        </div>
    </Portal>
{/if}

<FullscreenImageViewer
    bind:open={inlayViewerOpen}
    src={inlayViewerSrc}
    alt={inlayViewerId}
    title={currentInlayViewerItem?.name ?? inlayViewerId}
    subtitle={inlayViewerId}
    position={inlayViewerIndex}
    total={inlayViewerEntries.length}
    canGoPrev={inlayViewerIndex > 0}
    canGoNext={inlayViewerIndex >= 0 && inlayViewerIndex < inlayViewerEntries.length - 1}
    onOpenChange={open => {
        if (!open) closeInlayViewer()
    }}
    onPrev={() => moveInlayViewer(-1)}
    onNext={() => moveInlayViewer(1)}
    onDelete={(currentInlayViewerEntry?.messageIndex ?? -1) >= 0 ? deleteCurrentInlayReference : undefined}
    onDownload={downloadCurrentInlay}
>
    {#snippet actions()}
        {#if currentInlayViewerItem}
            <AssetViewerActions
                onCopy={copyCurrentInlayReference}
                onDownload={downloadCurrentInlay}
                onDelete={(currentInlayViewerEntry?.messageIndex ?? -1) >= 0 ? deleteCurrentInlayReference : undefined}
            />
        {/if}
    {/snippet}

    {#snippet metadataOverlay()}
        {#if currentInlayViewerItem}
            <InlayViewerMetadata
                item={currentInlayViewerItem}
                characterName={currentCharacter?.name ?? null}
                chatName={currentChatSlot?.name ?? null}
            />
        {/if}
    {/snippet}
</FullscreenImageViewer>

<style>
    .chat-composer-sticky-backdrop {
        background: var(--no-chat-background, var(--risu-theme-darkbg));
    }

    .chat-side-navigation {
        bottom: calc(10rem + env(safe-area-inset-bottom, 0px));
    }

    :global(.default-chat-screen > :not([data-chat-scroll-anchor])) {
        overflow-anchor: none;
    }

    :global(.default-chat-screen > [data-chat-scroll-phase]) {
        width: 100%;
        height: 0;
        min-height: 0;
        margin-top: auto;
        flex: 0 0 auto;
        overflow-anchor: none;
        pointer-events: none;
    }

    :global(.default-chat-screen > [data-chat-scroll-anchor]) {
        width: 100%;
        height: 1px;
        min-height: 1px;
        flex: 0 0 1px;
        overflow-anchor: auto;
        pointer-events: none;
    }

    /* Viewport resizing must not pull the native anchor against active scrolling. */
    :global(.default-chat-screen[data-chat-direct-manipulation] > [data-chat-scroll-anchor]),
    :global(.default-chat-screen[data-chat-history-read] > [data-chat-scroll-anchor]) {
        overflow-anchor: none;
    }

    /* In history, the messages in view anchor so content settling above doesn't push them. */
    :global(.default-chat-screen[data-chat-history-read] > :not([data-chat-scroll-anchor], [data-chat-scroll-phase])) {
        overflow-anchor: auto;
    }

    .chat-process-stage-1 {
        border-top-color: var(--risu-theme-primary);
        border-left-color: var(--risu-theme-primary);
    }

    .chat-process-stage-2 {
        border-top-color: var(--risu-theme-danger);
        border-left-color: var(--risu-theme-danger);
    }

    .chat-process-stage-3 {
        border-top-color: var(--risu-theme-success);
        border-left-color: var(--risu-theme-success);
    }

    .chat-process-stage-4 {
        border-top-color: var(--risu-theme-scoped);
        border-left-color: var(--risu-theme-scoped);
    }
    /* Place gemini-cache-keeper's injected timer beside the send button. */
    :global(.plugin-compat-items-stretch #gck-cache-timer) {
        position: relative !important;
        inset: auto !important;
        transform: none !important;
        margin-left: auto;
    }
</style>
