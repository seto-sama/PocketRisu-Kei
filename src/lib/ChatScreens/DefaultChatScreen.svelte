<script lang="ts">
    import { getChatBoundPersona } from 'src/ts/chatBindingState'

    import { getChatPage } from 'src/ts/storage/chatSelection.svelte'
    import { selectedFirstMessage } from 'src/ts/process/selectedFirstMessage'
    import { deleteSwipeWithUndo } from 'src/ts/chatUndo'

    import {
        ChevronUpIcon,
        ChevronDownIcon,
        ChevronsUpIcon,
        ChevronsDownIcon,
        ArrowDownIcon,
        CompassIcon,
    } from '@lucide/svelte'
    import {
        DBState,
        invalidateChatMessageRender,
        createSimpleCharacter,
        ScrollToMessageStore,
        clearMessageScrollRequest,
        additionalFloatingActionButtons,
        chatPanelStore,
        selIdState,
        uiState,
    } from '../../ts/stores.svelte'
    import { onDestroy, tick, untrack } from 'svelte'
    import type { Attachment } from 'svelte/attachments'
    import Chat from './Chat.svelte'
    import { getAdditionalChatLoadPages, getInitialChatLoadPages } from 'src/ts/chatLoadPages'
    import { loadTogglesFromChat, type Chat as ChatData, type Message } from '../../ts/storage/database.svelte'
    import { ensureMessageId } from 'src/ts/storage/messageIdentity'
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
    import { devicePixelRatio } from 'svelte/reactivity/window'
    import { floorCssLengthToPhysicalPixel } from 'src/ts/gui/physicalPixel'
    import { language } from '../../lang'
    import { recoverAuxiliaryTranslationJobs } from '../../ts/translator/translator'
    import { alertError, notifyError } from '../../ts/alert.svelte'
    import { playNotificationSound } from '../../ts/notificationSound'
    import { processScript } from 'src/ts/process/scripts'
    import CreatorQuote from './CreatorQuote.svelte'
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
    import {
        applyCancelledRerollSession,
        prepareChatReroll,
        shouldRetainRerollProjectionForCanonical,
        type PreparedChatReroll,
    } from 'src/ts/process/revenant/chatGeneration'
    import { runTrigger } from 'src/ts/process/triggers'
    import { hasLuaTrigger, preloadLuaRuntime } from 'src/ts/process/scriptings'
    import { createEntityId } from 'src/ts/id'
    import { processMultiCommand } from 'src/ts/process/command'
    import { runAutomaticRerolls, type AutomaticRerollResult } from 'src/ts/process/automaticReroll'
    import { getInlayMeta } from 'src/ts/process/files/inlays'
    import { canonicalizeInlayTokens, getFirstInlayId } from 'src/ts/util/inlayTokens'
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
    import OnboardingDialog from '../Others/OnboardingDialog.svelte'
    import { getActiveOnboarding } from 'src/ts/onboarding'
    import { getCurrentImageGenerationPreset } from 'src/ts/imageGeneration/presets'
    import { navigateToRequestStatusChat } from 'src/ts/status/requestStatusNavigation'
    import { HIDE_ALL_IMAGES_LINK_ATTRIBUTE, replaceBrokenChatImage } from 'src/ts/parser/imageNotice'
    import { isChatImagePreloadingEnabled } from 'src/ts/parser/chatImagePreload'
    import { preloadInlayAssets } from 'src/ts/parser/inlayRender'
    import ChatInlayViewer from './ChatInlayViewer.svelte'
    import { getInlayViewerTarget, type ChatInlayViewerEntry } from './chatInlayViewer'
    import ChatComposer from './ChatComposer.svelte'

    import ImageGenerationDialog from './ImageGenerationDialog.svelte'
    import TranslationDialog from './TranslationDialog.svelte'

    interface Props {
        openModuleList?: boolean
        openChatList?: boolean
        customStyle?: string
        portalTarget?: HTMLElement | null
    }

    let messageInput: string = $state('')
    let imageGenerationOpen = $state(false)
    let translationOpen = $state(false)
    let composer = $state<ReturnType<typeof ChatComposer>>()
    let onboardingOpen = $state(false)
    let imageRerollingTarget = $state.raw<{ roomId: string; messageId: string } | null>(null)
    let loadPages = $state(getInitialChatLoadPages(DBState.db))
    let fileInput: string[] = $state([])
    let showNewMessageButton = $state(false)
    let showScrollNav = $state(false)
    let scrollNavTimer: ReturnType<typeof setTimeout> | null = null
    let chatsInstance = $state<ReturnType<typeof Chats>>()
    let chatScreenRoot: HTMLDivElement | null = $state(null)
    let composerHeight = $state(0)
    const composerToolbarOffset = $derived(floorCssLengthToPhysicalPixel(composerHeight, devicePixelRatio.current ?? 1))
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
    let activeOnboarding = $derived(currentChatReady ? getActiveOnboarding(currentCharacter) : null)
    let currentChatHydrationFailure = $derived(
        currentCharacter?.chaId && currentChatSlot?.id
            ? chatHydrationFailures.get(chatHydrationKey(currentCharacter.chaId, currentChatSlot.id))
            : undefined,
    )
    let currentChat = $derived(currentChatReady ? currentChatSlot.message : [])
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
    let viewerTarget = $state.raw<ChatInlayViewerEntry | null>(null)
    const displayedFirstMessage = $derived(
        currentCharacter ? selectedFirstMessage(currentCharacter, currentChatFmIndex) : '',
    )

    function handleChatScreenAction(event: MouseEvent | KeyboardEvent) {
        if (event instanceof KeyboardEvent && event.key !== 'Enter' && event.key !== ' ') return
        if (
            event.type === 'click' &&
            event.target instanceof Element &&
            event.target.closest(`[${HIDE_ALL_IMAGES_LINK_ATTRIBUTE}]`)
        ) {
            event.preventDefault()
            event.stopPropagation()
            void import('src/ts/setting/searchIndex').then(({ openSettingItem }) =>
                openSettingItem('display.hideAllImages'),
            )
            return
        }
        const target = getInlayViewerTarget(event.target)
        if (!target) return
        event.preventDefault()
        event.stopPropagation()
        viewerTarget = target
    }

    function handleChatImageError(event: Event) {
        const target = event.target
        if (!(target instanceof HTMLImageElement) || !target.closest('[data-chat-index]')) return
        // ChatBody owns bare asset names until it marks them unmatched with noimage.
        if (!target.hasAttribute('noimage') && !/^([a-z][a-z\d+.-]*:|\/)/i.test(target.getAttribute('src') ?? ''))
            return
        replaceBrokenChatImage(target)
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

    function lastActiveMessage(messages: Message[], role?: Message['role']) {
        return messages.findLast(message => !message.isComment && !message.disabled && (!role || message.role === role))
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
        const messageId = ensureMessageId(message).chatId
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
            if (currentChatSlot?.id === chat.id && lastActiveMessage(chat.message)?.chatId === messageId)
                scrollToBottom()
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
        viewerTarget = null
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
    let currentRoomHasMainGeneration = $derived(!!currentRoomForegroundGeneration || !!currentRevenantWorkflow)

    onDestroy(() => {
        if (scrollNavTimer) clearTimeout(scrollNavTimer)
        // Unmount can precede the selection change; detach any remaining observers.
        for (const context of foregroundGenerationContexts) {
            context.detachController.abort()
        }
    })

    // Switching rooms detaches the observer without cancelling server work.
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

    const messageNav = [
        { icon: ChevronUpIcon, action: () => chatScrollController?.navigateMessage('prev') },
        { icon: ChevronDownIcon, action: () => chatScrollController?.navigateMessage('next') },
    ]
    const scrollNav = $derived(
        DBState.db.scrollButtonType === 'four'
            ? [
                  { icon: ChevronsUpIcon, action: () => chatScrollController?.scrollToEdge('top', 'smooth') },
                  ...messageNav,
                  { icon: ChevronsDownIcon, action: () => chatScrollController?.scrollToEdge('bottom', 'smooth') },
              ]
            : messageNav,
    )

    const newMessageStyles: Record<string, string> = {
        'bottom-center': 'bottom-16 left-1/2 -translate-x-1/2 px-4 py-2 rounded-full gap-2',
        'bottom-right': 'bottom-20 right-4 px-4 py-2 rounded-full gap-2',
        'bottom-left': 'bottom-20 left-4 px-4 py-2 rounded-full gap-2',
        'floating-circle': 'bottom-36 right-4 w-12 h-12 rounded-full justify-center',
        'right-center': 'top-1/2 right-2 -translate-y-1/2 px-2 py-3 rounded-l-lg flex-col gap-1',
        'top-bar': 'top-2 left-1/2 -translate-x-1/2 px-6 py-1.5 rounded-full gap-2 text-sm',
    }
    const newMessageStyle = $derived(DBState.db.newMessageButtonStyle || 'bottom-center')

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

        const generationCharacter = currentCharacter
        const generationChat = currentChatSlot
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
        let initialResult: AutomaticRerollResult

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
            initialResult = await sendChatMain(foregroundContext)
        } finally {
            releaseForegroundGeneration(foregroundContext)
        }
        if (initialResult.generated && !initialResult.detached && !initialResult.toolExecuted) {
            await runAutomaticRerolls(DBState.db.genTime, () => reroll(undefined, true))
        }
    }

    function getSwipeTargetMsg(idx?: number) {
        if (idx === undefined) return lastActiveMessage(currentChat, 'char')
        const msg = currentChat[idx]
        if (!msg) return null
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
        const activeMessage = idx === undefined ? lastActiveMessage(currentChat) : currentChat[idx]
        if (activeMessage?.kind === 'imageGeneration') {
            await rerollGeneratedImage(activeMessage)
            return failedGenerationAttempt()
        }
        // Historical rerolls are image-only; text generation targets the latest active response.
        if (idx !== undefined) return failedGenerationAttempt()
        const rerollCharacter = currentCharacter
        const rerollChat = currentChatSlot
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
        const foregroundContext = beginForegroundGeneration(generationTarget)
        let attempt: AutomaticRerollResult
        try {
            rerollChat.isStreaming = true
            rerollChat.message = prepared.generationMessages
            beginGenerationMessageProjection(rerollChat, {
                messageChatId,
                characterId: rerollCharacter.chaId,
                rerollSnapshot: prepared.rerollSnapshot,
            })
            attempt = await sendChatMain(foregroundContext, {
                rerollSnapshot: prepared.rerollSnapshot,
                durableInputCommit: prepared.durableInputCommit,
                messageChatId,
                automatic,
            })
        } finally {
            releaseForegroundGeneration(foregroundContext)
        }

        if (attempt.generated) return attempt
        // Cancel keeps the partial swipe. A pending server commit still needs its placeholder.
        if (foregroundContext.abortRequested && applyCancelledRerollSession(rerollChat, prepared.session))
            return attempt
        if (shouldRetainRerollProjectionForCanonical(foregroundContext)) return attempt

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

    function moveSwipe(direction: -1 | 1, idx?: number) {
        const message = getSwipeTargetMsg(idx)
        if (!message?.swipes?.length || message.swipeId === undefined) return

        const count = message.swipes.length
        message.swipeId = (message.swipeId + direction + count) % count
        message.data = message.swipes[message.swipeId]
        invalidateSwipeMessage(message, idx)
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
        foregroundContext: ForegroundGenerationContext,
        reroll?: Pick<PreparedChatReroll, 'rerollSnapshot' | 'durableInputCommit'> & {
            messageChatId: string
            automatic: boolean
        },
    ): Promise<AutomaticRerollResult> {
        const { abortController, detachController, origin } = foregroundContext
        let generated = false
        let detached = false
        let toolExecuted = false
        try {
            generated = await sendChat(-1, {
                signal: abortController.signal,
                detachSignal: detachController.signal,
                onDetached: () => (detached = true),
                onWorkflowStarted: workflowId => {
                    foregroundContext.workflowId = workflowId
                },
                onMainRequestResult: result => {
                    toolExecuted ||= result.toolExecuted
                },
                suppressTts: reroll?.automatic ?? false,
                rerollSnapshot: reroll?.rerollSnapshot,
                durableInputCommit: reroll?.durableInputCommit,
                messageChatId: reroll?.messageChatId,
                generationTarget: origin,
            })
        } catch (error) {
            if (!detached && !shouldSuppressGenerationErrorModal(error, abortController.signal)) {
                console.error(error)
                alertError(error)
            }
        }
        if (!detached) {
            chatProcessState.busy = false
            playNotificationSound(DBState.db.messageSound, DBState.db.messageSoundVolume)
        }
        // Retain detached generations so reroll cleanup leaves their branch in place.
        return {
            generated: detached || generated,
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
        try {
            await finishRevenantWorkflow(workflow.workflowId, 'cancelled')
        } catch (error) {
            console.error('[GenerationWorkflow] Failed to cancel workflow:', error)
            alertError(error)
            if (currentCharacter?.chaId === workflow.characterId && currentChatSlot?.id === workflow.roomId) {
                void recoverRevenantGenerationsForChat(currentCharacter, currentChatSlot)
            }
        } finally {
            workflowCancellationIds = workflowCancellationIds.filter(workflowId => workflowId !== workflow.workflowId)
        }
    }

    const boundPersona = $derived(getChatBoundPersona(DBState.db, currentChatSlot))
    const persona = $derived(boundPersona ?? DBState.db.personas[DBState.db.selectedPersona])
    const currentUsername = $derived(boundPersona?.name ?? DBState.db.username)
</script>

<div
    class="w-full h-full relative"
    class:pocketrisu-standard-chat-surface={DBState.db.theme === '' && selIdState.selId >= 0}
    style={customStyle}
    style:--chat-fixed-composer-height={DBState.db.fixedChatTextarea ? `${composerToolbarOffset}px` : '0px'}
    {@attach trackFixedComposerBounds(DBState.db.fixedChatTextarea)}
>
    {#if currentCharacter?.type === 'character'}
        <ImageGenerationDialog bind:open={imageGenerationOpen} character={currentCharacter} />
    {/if}
    <TranslationDialog bind:open={translationOpen} onConfirm={text => composer?.appendTranslation(text)} />

    {#if activeOnboarding}
        <OnboardingDialog bind:open={onboardingOpen} character={currentCharacter} chat={currentChatSlot} />
    {/if}

    {#if DBState.db.scrollButtonType !== 'off' && currentChat.length > 0}
        <Portal>
            <div
                class="chat-side-navigation risu-layer-sticky fixed right-3 flex flex-col rounded-lg bg-lightbg/70 backdrop-blur-sm border border-darkborderc border-opacity-30 shadow-lg overflow-hidden transition-opacity duration-300"
                class:opacity-0={!showScrollNav}
                class:pointer-events-none={!showScrollNav}
            >
                {#each scrollNav as { icon: Icon, action }, index}
                    {#if index}<div class="border-t border-darkborderc border-opacity-30"></div>{/if}
                    <button
                        class="w-9 h-9 text-subtext risu-interactive-foreground hover:bg-darkbg/50 flex items-center justify-center transition-colors"
                        onclick={() => {
                            bumpScrollNav()
                            action()
                        }}
                    >
                        <Icon size={18} />
                    </button>
                {/each}
            </div>
        </Portal>
    {/if}

    {#if showNewMessageButton && newMessageStyles[newMessageStyle]}
        {const circle = $derived(newMessageStyle === 'floating-circle')}
        {const vertical = $derived(newMessageStyle === 'right-center')}
        <button
            class="risu-layer-chrome absolute bg-primary text-on-primary shadow-lg flex items-center risu-interactive-primary transition-colors {newMessageStyles[
                newMessageStyle
            ]}"
            onclick={scrollToBottom}
            title={circle ? language.newMessage : undefined}
            aria-label={language.newMessage}
        >
            <ArrowDownIcon size={circle ? 20 : vertical || newMessageStyle === 'top-bar' ? 12 : 16} />
            {#if !circle}
                <span class:text-xs={vertical} class:writing-mode-vertical={vertical}>{language.newMessage}</span>
            {/if}
        </button>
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
            <ChatComposer
                bind:this={composer}
                {currentCharacter}
                {currentChatSlot}
                {currentChatReady}
                bind:imageGenerationOpen
                bind:translationOpen
                {fixedComposerLeft}
                {fixedComposerWidth}
                bind:composerHeight
                {currentRoomHasMainGeneration}
                {workflowCancelInFlight}
                {send}
                {reroll}
                {abortChat}
                {persistDraftNow}
                bind:messageInput
                bind:fileInput
                bind:openChatList
                bind:openModuleList
                activePersonaName={persona?.name || 'User'}
                onOnboarding={activeOnboarding
                    ? () => {
                          onboardingOpen = true
                      }
                    : undefined}
            />
        {/snippet}

        <div
            class="h-full w-full flex flex-col overflow-y-auto overscroll-y-contain relative default-chat-screen"
            data-chat-scroll-root
            bind:this={chatScreenRoot}
            onclickcapture={handleChatScreenAction}
            onkeydowncapture={handleChatScreenAction}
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
                        {#if aiLawApplies() && currentChat.length === 0}
                            <div
                                class="generated-by-ai-disclaimer ml-auto mr-auto mt-4 text-subtext italic max-w-2/3 wrap-break-word text-center"
                            >
                                {language.generatedByAIDisclaimer}
                            </div>
                        {/if}
                        {#if !currentCharacter.removedQuotes && currentCharacter.creatorNotes.length >= 2}
                            <CreatorQuote
                                quote={currentCharacter.creatorNotes}
                                onRemove={() => {
                                    currentCharacter.removedQuotes = true
                                }}
                            />
                        {/if}
                        <Chat
                            character={createSimpleCharacter(currentCharacter)}
                            name={currentCharacter.name}
                            message={displayedFirstMessage}
                            role="char"
                            img={getCharImage(currentCharacter.image, 'css')}
                            idx={-1}
                            totalLength={currentChat.length}
                            altGreeting={currentCharacter.alternateGreetings.length > 0 &&
                                (currentChat.length === 0 || DBState.db.showPreviousChatSwipeButtons)}
                            disabled={currentChatSlot.firstMessageDisabled === true}
                            largePortrait={currentCharacter.largePortrait}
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
                            totalPages={currentCharacter.alternateGreetings.length + 1}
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
                    onNextSwipe={idx => moveSwipe(1, idx)}
                    onDeleteSwipe={deleteSwipe}
                    unReroll={idx => moveSwipe(-1, idx)}
                    {currentCharacter}
                    {currentUsername}
                    userIcon={persona?.icon}
                    chatRoomId={currentChatSlot?.id ?? ''}
                    roomIsStreaming={currentChatSlot?.isStreaming ?? false}
                    roomIsResponding={currentRoomHasMainGeneration}
                    imageRerollingMessageId={imageRerollingTarget?.roomId === currentChatSlot?.id
                        ? imageRerollingTarget.messageId
                        : null}
                    userIconPortrait={persona?.largePortrait}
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

{#if viewerTarget && currentChatSlot}
    {#key viewerTarget}
        <ChatInlayViewer
            target={viewerTarget}
            firstMessage={displayedFirstMessage}
            owner={currentCharacter}
            chat={currentChatSlot}
            onClose={() => {
                viewerTarget = null
            }}
        />
    {/key}
{/if}

<style>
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
</style>
