<script lang="ts">
    import { untrack } from 'svelte'
    import type { Attachment } from 'svelte/attachments'
    import {
        CompassIcon,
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
        WandSparklesIcon,
        ClipboardListIcon,
    } from '@lucide/svelte'
    import { notifyError } from 'src/ts/alert.svelte'
    import { language } from 'src/lang'
    import { DBState, additionalChatMenu, overlayState, showPopupEditor } from 'src/ts/stores.svelte'
    import type { character, Chat } from 'src/ts/storage/database.svelte'
    import { chatProcessState } from 'src/ts/process/index.svelte'
    import { getInlayAsset } from 'src/ts/process/files/inlays'
    import { createFrameScheduler } from 'src/ts/util'
    import PluginDefinedIcon from '../Others/PluginDefinedIcon.svelte'
    import { chatWidthClass } from './chatLayout'
    import { openKeiClipboardPicker, keiClipboardEnabled } from 'src/ts/clipboard/keiClipboard.svelte'
    import { onPopupEditorRequest } from 'src/ts/gui/editableField'
    import * as DropdownMenu from '../UI/components/dropdown-menu'
    import IconButtonGroup from '../UI/components/IconButtonGroup.svelte'
    import { autoSizeTextarea } from 'src/ts/gui/autoSizeTextarea.svelte'
    import { isMobile } from 'src/ts/platform'
    import { stopTTS } from 'src/ts/process/tts'
    import { postChatFile } from 'src/ts/process/files/multisend'

    interface Props {
        currentCharacter: character
        currentChatSlot: Chat
        currentChatReady: boolean
        activePersonaName: string
        imageGenerationOpen: boolean
        translationOpen: boolean
        fixedComposerLeft: number
        fixedComposerWidth: number
        composerHeight: number
        currentRoomHasMainGeneration: boolean
        workflowCancelInFlight: boolean
        send: () => void
        reroll: () => void
        abortChat: () => void
        persistDraftNow: () => void
        messageInput: string
        fileInput: string[]
        openChatList: boolean
        openModuleList: boolean
        onOnboarding?: () => void
    }

    let {
        currentCharacter,
        currentChatSlot,
        currentChatReady,
        activePersonaName,
        imageGenerationOpen = $bindable(),
        translationOpen = $bindable(),
        fixedComposerLeft,
        fixedComposerWidth,
        composerHeight = $bindable(),
        currentRoomHasMainGeneration,
        workflowCancelInFlight,
        send,
        reroll,
        abortChat,
        persistDraftNow,
        messageInput = $bindable(),
        fileInput = $bindable(),
        openChatList = $bindable(),
        openModuleList = $bindable(),
        onOnboarding,
    }: Props = $props()

    const willResend = $derived(
        messageInput === '' && fileInput.length === 0 && currentChatSlot?.message?.at(-1)?.role === 'user',
    )

    const composerWidthClass = $derived(DBState.db.theme === '' ? chatWidthClass(DBState.db.standardChatWidth) : '')
    let inputHeight = $state('auto')
    let inputOverflow = $state(false)
    let inputEle = $state<HTMLTextAreaElement>()

    const trackComposerMetrics: Attachment<HTMLElement> = node => {
        const update = () => {
            composerHeight = node.getBoundingClientRect().height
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

    function shouldSendOnEnter(e: KeyboardEvent): boolean {
        const mode = isMobile ? DBState.db.sendKeyMobile : DBState.db.sendKeyPC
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

    function handleKeydown(event: KeyboardEvent) {
        if (event.key === 'Enter' && !event.isComposing && shouldSendOnEnter(event)) {
            event.preventDefault()
            send()
        } else if (event.ctrlKey && event.key.toLowerCase() === 'm') {
            event.preventDefault()
            reroll()
        }
    }

    async function attachFiles(source: string | File) {
        const room = currentChatSlot
        try {
            const results = await postChatFile(
                typeof source === 'string'
                    ? source
                    : {
                          name: source.name,
                          data: new Uint8Array(await source.arrayBuffer()),
                      },
            )
            if (room !== currentChatSlot) return
            for (const result of results ?? []) {
                if (result?.type === 'asset') fileInput.push(result.data)
                if (result?.type === 'text') messageInput += `{{file::${result.name}::${result.data}}}`
            }
        } catch (error) {
            notifyError(error)
        }
    }

    function pasteImages(event: ClipboardEvent) {
        for (const item of event.clipboardData?.items ?? []) {
            if (item.kind !== 'file' || !item.type.startsWith('image/')) continue
            const file = item.getAsFile()
            if (!file) continue
            event.preventDefault()
            void attachFiles(file)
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

    export function appendTranslation(translation: string) {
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
            <DropdownMenu.Root>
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
                        {#if DBState.db.ttsEnabled && currentCharacter?.ttsPresetId}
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
                        <DropdownMenu.Item data-file-picker onSelect={() => attachFiles(messageInput)}>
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
                                currentChatSlot.modules ??= []
                                openModuleList = true
                            }}
                        >
                            <PackageIcon /><span>{language.module.plural}</span>
                        </DropdownMenu.Item>
                        {#if onOnboarding}
                            <DropdownMenu.Item onSelect={() => onOnboarding()}>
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
                onkeydown={handleKeydown}
                onpaste={pasteImages}
                onblur={persistDraftNow}
                style:height={inputHeight}></textarea>

            {#if currentRoomHasMainGeneration}
                <button
                    aria-label={language.cancel}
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
                        <img src={inlayAsset.data} alt="Inlay" class="max-w-48 max-h-48 border border-darkborderc" />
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

<style>
    .chat-composer-sticky-backdrop {
        background: var(--no-chat-background, var(--risu-theme-darkbg));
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
