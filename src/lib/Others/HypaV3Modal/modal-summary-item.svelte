<script lang="ts">
    import { contextAction } from 'src/ts/gui/longtouch'
    import { tick, untrack } from 'svelte'
    import { getChatPage } from 'src/ts/storage/chatSelection.svelte'

    import {
        LanguagesIcon,
        StarIcon,
        RefreshCwIcon,
        Trash2Icon,
        ScissorsLineDashedIcon,
        XIcon,
        CheckIcon,
        TagIcon,
        ChevronDownIcon as CategoryChevronDownIcon,
        ChevronUpIcon,
        ChevronDownIcon,
    } from '@lucide/svelte'
    import { language } from 'src/lang'
    import {
        type SerializableHypaV3Data,
        type SerializableSummary,
        summarize,
        getCurrentHypaV3Preset,
    } from 'src/ts/process/memory/hypav3'
    import { type OpenAIChat } from 'src/ts/process/index.svelte'
    import { type Message } from 'src/ts/storage/database.svelte'
    import { translateHTML } from 'src/ts/translator/translator'
    import { alertConfirm } from 'src/ts/alert.svelte'
    import { DBState, selIdState } from 'src/ts/stores.svelte'
    import type {
        SummaryItemState,
        ExpandedMessageState,
        SearchState,
        Category,
        ResummarySelectionState,
    } from './types'
    import {
        alertConfirmTwice,
        getFirstMessage,
        processHypaV3Message,
        getCategoryName,
        translateChatMessage,
    } from './utils'
    import IconButton from '../../UI/components/IconButton.svelte'
    import IconButtonGroup from '../../UI/components/IconButtonGroup.svelte'
    import Textarea from '../../UI/components/Textarea.svelte'
    import Badge from '../../UI/components/Badge.svelte'
    import Button from '../../UI/components/Button.svelte'
    import * as DropdownMenu from '../../UI/components/dropdown-menu'
    import Checkbox from '../../UI/components/Checkbox.svelte'

    interface Props {
        summaryIndex: number
        hypaV3Data: SerializableHypaV3Data
        summaryItemStateMap: WeakMap<SerializableSummary, SummaryItemState>
        expandedMessageState: ExpandedMessageState
        searchState: SearchState
        filterSelected: boolean
        categories: Category[]
        resummarySelectionState: ResummarySelectionState
        collapsedSummaries: Set<number>
        summarySignal: AbortSignal
        onRequestStatusActivate: () => void
        onToggleSummarySelection: (index: number) => void
        onToggleCollapse: (index: number) => void
    }

    let {
        summaryIndex,
        hypaV3Data,
        summaryItemStateMap,
        expandedMessageState = $bindable(),
        searchState = $bindable(),
        filterSelected,
        categories,
        resummarySelectionState,
        collapsedSummaries,
        summarySignal,
        onRequestStatusActivate,
        onToggleSummarySelection,
        onToggleCollapse,
    }: Props = $props()

    const summary = $derived(hypaV3Data.summaries[summaryIndex])
    const summaryItemState = $state<SummaryItemState>({
        originalRef: null,
        translationRef: null,
        rerolledTranslationRef: null,
        chatMemoRefs: null,
    })

    let isTranslating = $state(false)
    let translation = $state<string | null>(null)
    let isRerolling = $state(false)
    let rerolled = $state<string | null>(null)
    let isTranslatingRerolled = $state(false)
    let rerolledTranslation = $state<string | null>(null)

    $effect.pre(() => {
        summaryItemStateMap.set(summary, summaryItemState)
    })

    $effect.pre(() => {
        void summary?.chatMemos?.length

        untrack(() => {
            summaryItemState.chatMemoRefs = new Array(summary.chatMemos.length).fill(null)

            expandedMessageState = null
            searchState = null
        })
    })

    async function toggleTranslate(regenerate: boolean): Promise<void> {
        if (isTranslating) return

        if (translation) {
            translation = null
            return
        }

        isTranslating = true
        translation = language.loading
        await revealField(() => summaryItemState.translationRef)

        translation = await translationOrError(translateHTML(summary.text, false, '', -1, regenerate))
        isTranslating = false
    }

    async function revealField(getRef: () => HTMLTextAreaElement | null): Promise<void> {
        await tick()
        const ref = getRef()
        ref?.focus()
        ref?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }

    async function translationOrError(task: Promise<string>): Promise<string> {
        try {
            return await task
        } catch (error) {
            return `Translation failed: ${error}`
        }
    }

    function toggleImportant(): void {
        summary.isImportant = !summary.isImportant
    }

    function isOrphan(): boolean {
        return summary.chatMemos.some(chatMemo => !findChatMemoMessage(chatMemo))
    }

    async function toggleReroll(): Promise<void> {
        if (isRerolling) return
        if (isOrphan()) return

        isRerolling = true
        rerolled = language.loading

        try {
            const toSummarize: OpenAIChat[] = await Promise.all(
                summary.chatMemos.map(async chatMemo => {
                    const message = await getMessageFromChatMemo(chatMemo)

                    return {
                        role: (message.role === 'char' ? 'assistant' : message.role) as OpenAIChat['role'],
                        content: message.data,
                    }
                }),
            )

            const summarizeResult = await summarize(toSummarize, false, {
                signal: summarySignal,
                onRequestStatusActivate,
            })

            rerolled = summarizeResult
        } catch {
            if (summarySignal.aborted) return
            rerolled = 'Reroll failed'
        } finally {
            isRerolling = false
        }
    }

    function findChatMemoMessage(chatMemo: string | null): { msg: Message; msgIndex: number } | null {
        if (chatMemo == null) {
            const firstMessage = getFirstMessage()

            return firstMessage ? { msg: { role: 'char', data: firstMessage }, msgIndex: -1 } : null
        }

        const char = DBState.db.characters[selIdState.selId]
        const chat = char.chats[getChatPage(char)]
        const msgIndex = chat.message.findIndex(m => m.chatId === chatMemo)
        return msgIndex === -1 ? null : { msg: chat.message[msgIndex], msgIndex }
    }

    async function getMessageFromChatMemo(chatMemo: string | null): Promise<Message | null> {
        const found = findChatMemoMessage(chatMemo)
        return found ? await processFoundMessage(found) : null
    }

    async function processFoundMessage(found: { msg: Message; msgIndex: number }): Promise<Message> {
        return await processHypaV3Message(
            found.msg,
            found.msgIndex,
            getCurrentHypaV3Preset().settings.processRegexScript,
        )
    }

    async function deleteThis(): Promise<void> {
        if (await alertConfirm(language.hypaV3Modal.deleteThisConfirmMessage)) {
            hypaV3Data.summaries = hypaV3Data.summaries.filter((_, i) => i !== summaryIndex)
        }
    }

    async function deleteAfter(): Promise<void> {
        if (
            await alertConfirmTwice(
                language.hypaV3Modal.deleteAfterConfirmMessage,
                language.hypaV3Modal.deleteAfterConfirmSecondMessage,
            )
        ) {
            hypaV3Data.summaries.splice(summaryIndex + 1)
        }
    }

    async function toggleTranslateRerolled(regenerate: boolean): Promise<void> {
        if (isTranslatingRerolled) return

        if (rerolledTranslation) {
            rerolledTranslation = null
            return
        }

        if (!rerolled) return

        isTranslatingRerolled = true
        rerolledTranslation = language.loading
        await revealField(() => summaryItemState.rerolledTranslationRef)

        rerolledTranslation = await translationOrError(translateHTML(rerolled, false, '', -1, regenerate))
        isTranslatingRerolled = false
    }

    function cancelRerolled(): void {
        rerolled = null
        rerolledTranslation = null
    }

    function applyRerolled(): void {
        summary.text = rerolled
        translation = null
        rerolled = null
        rerolledTranslation = null
    }

    async function toggleTranslateExpandedMessage(regenerate: boolean): Promise<void> {
        if (!expandedMessageState || expandedMessageState.isTranslating) return

        if (expandedMessageState.translation) {
            expandedMessageState.translation = null
            return
        }

        const found = findChatMemoMessage(expandedMessageState.selectedChatMemo)
        if (!found) return
        const message = await processFoundMessage(found)

        const state = expandedMessageState
        state.isTranslating = true
        state.translation = language.loading
        await revealField(() => state.translationRef)

        state.translation = await translationOrError(
            translateChatMessage(found.msg, found.msgIndex, message.data, regenerate),
        )
        state.isTranslating = false
    }

    function isMessageExpanded(chatMemo: string | null): boolean {
        if (!expandedMessageState) return false

        return expandedMessageState.summaryIndex === summaryIndex && expandedMessageState.selectedChatMemo === chatMemo
    }

    function toggleExpandMessage(chatMemo: string | null): void {
        expandedMessageState = isMessageExpanded(chatMemo)
            ? null
            : {
                  summaryIndex,
                  selectedChatMemo: chatMemo,
                  isTranslating: false,
                  translation: null,
                  translationRef: null,
              }
    }

    function toggleSummaryCollapse(): void {
        onToggleCollapse(summaryIndex)
    }

    function isCollapsed(): boolean {
        return collapsedSummaries.has(summaryIndex)
    }

    function isSelected(): boolean {
        return resummarySelectionState.selectedSummaries.has(summaryIndex)
    }
</script>

<div
    class="flex flex-col rounded-md border bg-lightbg/50 p-3 text-maintext {isSelected()
        ? 'border-lightborderc'
        : 'border-darkborderc'}"
>
    <div class="flex items-center justify-between">
        <div class="flex min-w-0 flex-wrap items-center gap-2">
            {#if resummarySelectionState.isEnabled}
                <Checkbox
                    card
                    check={isSelected()}
                    hiddenName
                    margin={false}
                    name={language.hypaV3Modal.summaryNumberLabel.replace('{0}', (summaryIndex + 1).toString())}
                    onChange={() => onToggleSummarySelection(summaryIndex)}
                />
            {/if}

            <span class="text-sm text-subtext">
                {language.hypaV3Modal.summaryNumberLabel.replace('{0}', (summaryIndex + 1).toString())}
            </span>

            <DropdownMenu.Root>
                <DropdownMenu.Trigger>
                    {#snippet child({ props })}
                        <Button {...props} size="xs" variant="secondary" title={language.hypaV3Modal.categoryManager}>
                            <TagIcon />
                            {getCategoryName(summary.categoryId, categories)}
                            <CategoryChevronDownIcon />
                        </Button>
                    {/snippet}
                </DropdownMenu.Trigger>
                <DropdownMenu.Content align="start" class="min-w-40">
                    {#each categories as category}
                        <DropdownMenu.Item
                            onSelect={() => {
                                summary.categoryId = category.id || undefined
                            }}
                        >
                            <TagIcon />
                            <span class="flex-1">{category.name}</span>
                            {#if (summary.categoryId || '') === category.id}
                                <CheckIcon class="text-primary" />
                            {/if}
                        </DropdownMenu.Item>
                    {/each}
                </DropdownMenu.Content>
            </DropdownMenu.Root>

            {#if filterSelected && hypaV3Data.metrics}
                <div class="flex flex-wrap gap-1">
                    {#if hypaV3Data.metrics.lastImportantSummaries.includes(summaryIndex)}
                        <Badge variant="info">Important</Badge>
                    {/if}
                    {#if hypaV3Data.metrics.lastRecentSummaries.includes(summaryIndex)}
                        <Badge variant="secondary">Recent</Badge>
                    {/if}
                    {#if hypaV3Data.metrics.lastSimilarSummaries.includes(summaryIndex)}
                        <Badge variant="success">Similar</Badge>
                    {/if}
                    {#if hypaV3Data.metrics.lastRandomSummaries.includes(summaryIndex)}
                        <Badge variant="warning">Random</Badge>
                    {/if}
                </div>
            {/if}
        </div>

        <IconButtonGroup>
            <IconButton
                tabindex={-1}
                onclick={() => toggleTranslate(false)}
                {@attach contextAction(event => {
                    event.preventDefault()
                    toggleTranslate(true)
                })}
            >
                <LanguagesIcon />
            </IconButton>

            <IconButton active={summary.isImportant} tabindex={-1} onclick={toggleImportant}>
                <StarIcon />
            </IconButton>

            <IconButton tabindex={-1} disabled={isOrphan()} onclick={async () => await toggleReroll()}>
                <RefreshCwIcon />
            </IconButton>

            <IconButton tone="destructive" tabindex={-1} onclick={async () => await deleteThis()}>
                <Trash2Icon />
            </IconButton>

            <IconButton tone="destructive" tabindex={-1} onclick={async () => await deleteAfter()}>
                <ScissorsLineDashedIcon />
            </IconButton>
        </IconButtonGroup>
    </div>

    <div class="mt-3">
        <Textarea
            fullwidth
            actionBar
            className="bg-darkbg"
            bind:textareaRef={summaryItemState.originalRef}
            bind:value={summary.text}
            onfocus={() => {
                if (searchState && !searchState.isNavigating) {
                    searchState.requestedSearchFromIndex = summaryIndex
                }
            }}
        />
    </div>

    {#if translation}
        <div class="mt-3">
            <div class="mb-3 text-sm text-subtext">
                {language.hypaV3Modal.translationLabel}
            </div>

            <Textarea
                fullwidth
                actionBar
                className="bg-darkbg"
                readonly
                tabindex={-1}
                bind:textareaRef={summaryItemState.translationRef}
                bind:value={translation}
            />
        </div>
    {/if}

    {#if rerolled}
        <div class="mt-3">
            <div class="flex items-center justify-between">
                <span class="text-sm text-subtext">{language.hypaV3Modal.rerolledSummaryLabel}</span>
                <IconButtonGroup>
                    <IconButton
                        tabindex={-1}
                        onclick={() => toggleTranslateRerolled(false)}
                        {@attach contextAction(event => {
                            event.preventDefault()
                            toggleTranslateRerolled(true)
                        })}
                    >
                        <LanguagesIcon />
                    </IconButton>

                    <IconButton tabindex={-1} onclick={cancelRerolled}>
                        <XIcon />
                    </IconButton>

                    <IconButton active activeColor="primary" tabindex={-1} onclick={applyRerolled}>
                        <CheckIcon />
                    </IconButton>
                </IconButtonGroup>
            </div>
        </div>

        <div class="mt-3">
            <Textarea fullwidth actionBar className="bg-darkbg" tabindex={-1} bind:value={rerolled} />
        </div>

        {#if rerolledTranslation}
            <div class="mt-3">
                <div class="mb-3 text-sm text-subtext">
                    {language.hypaV3Modal.rerolledTranslationLabel}
                </div>

                <Textarea
                    fullwidth
                    actionBar
                    className="bg-darkbg"
                    readonly
                    tabindex={-1}
                    bind:textareaRef={summaryItemState.rerolledTranslationRef}
                    bind:value={rerolledTranslation}
                />
            </div>
        {/if}
    {/if}

    <div class="mt-3">
        <div class="flex items-center justify-between">
            <button
                class="flex items-center gap-2 text-sm text-subtext transition-colors risu-interactive-foreground"
                tabindex="-1"
                aria-expanded={!isCollapsed()}
                onclick={toggleSummaryCollapse}
            >
                {#if isCollapsed()}
                    <ChevronDownIcon size={18} />
                {:else}
                    <ChevronUpIcon size={18} />
                {/if}
                <span>
                    {language.hypaV3Modal.connectedMessageCountLabel.replace(
                        '{0}',
                        summary.chatMemos.length.toString(),
                    )}
                </span>
            </button>

            <IconButtonGroup>
                <IconButton
                    tabindex={-1}
                    onclick={() => toggleTranslateExpandedMessage(false)}
                    {@attach contextAction(event => {
                        event.preventDefault()
                        toggleTranslateExpandedMessage(true)
                    })}
                >
                    <LanguagesIcon />
                </IconButton>
            </IconButtonGroup>
        </div>
    </div>

    {#if !isCollapsed()}
        <div class="mt-3 flex flex-wrap gap-2">
            {#key summary.chatMemos.length}
                {#each summary.chatMemos as chatMemo, memoIndex (chatMemo)}
                    <button
                        class="rounded-md border border-darkborderc bg-darkbg/40 px-2 py-1.5 text-xs text-subtext transition-colors risu-interactive-surface {isMessageExpanded(
                            chatMemo,
                        )
                            ? 'ring-2 ring-lightborderc'
                            : ''}"
                        tabindex="-1"
                        bind:this={summaryItemState.chatMemoRefs[memoIndex]}
                        onclick={() => toggleExpandMessage(chatMemo)}
                    >
                        {chatMemo == null ? language.hypaV3Modal.connectedFirstMessageLabel : chatMemo}
                    </button>
                {/each}
            {/key}
        </div>

        {#if expandedMessageState?.summaryIndex === summaryIndex}
            <div class="mt-3">
                {#await getMessageFromChatMemo(expandedMessageState.selectedChatMemo) then expandedMessage}
                    {#if expandedMessage}
                        <div class="mb-3 text-sm text-subtext">
                            {language.hypaV3Modal.connectedMessageRoleLabel.replace('{0}', expandedMessage.role)}
                        </div>

                        <Textarea
                            fullwidth
                            actionBar
                            className="bg-darkbg"
                            readonly
                            tabindex={-1}
                            value={expandedMessage.data}
                        />
                    {:else}
                        <span class="text-sm text-danger">{language.hypaV3Modal.connectedMessageNotFoundLabel}</span>
                    {/if}
                {:catch error}
                    <span class="text-sm text-danger">
                        {language.hypaV3Modal.connectedMessageLoadingError.replace('{0}', error.message)}
                    </span>
                {/await}
            </div>

            {#if expandedMessageState.translation}
                <div class="mt-3">
                    <div class="mb-3 text-sm text-subtext">
                        {language.hypaV3Modal.connectedMessageTranslationLabel}
                    </div>

                    <Textarea
                        fullwidth
                        actionBar
                        className="bg-darkbg"
                        readonly
                        tabindex={-1}
                        bind:textareaRef={expandedMessageState.translationRef}
                        bind:value={expandedMessageState.translation}
                    />
                </div>
            {/if}
        {/if}
    {/if}
</div>
