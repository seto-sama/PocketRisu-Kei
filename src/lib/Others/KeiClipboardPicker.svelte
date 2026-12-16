<script lang="ts">
    import { ClipboardCopyIcon, PinIcon, PinOffIcon, SearchIcon, Trash2Icon } from '@lucide/svelte'
    import { Command } from 'bits-ui'
    import { language } from 'src/lang'
    import {
        applyKeiClipboardChoice,
        clearKeiClipboard,
        pinKeiClipboardEntry,
        removeKeiClipboardEntry,
        keiClipboard,
        keiClipboardPicker,
        writeSystemClipboard,
    } from 'src/ts/clipboard/keiClipboard.svelte'
    import type { KeiClipboardEntry } from 'src/ts/clipboard/keiClipboardTypes'
    import { alertConfirm, notifyError, notifySuccess } from 'src/ts/alert.svelte'
    import Button from '../UI/components/Button.svelte'
    import Dialog from '../UI/components/Dialog.svelte'
    import IconButton from '../UI/components/IconButton.svelte'
    import IconButtonGroup from '../UI/components/IconButtonGroup.svelte'
    import { focusAdjacentRow } from 'src/lib/utils'

    let query = $state('')
    let highlightedId = $state('')
    // Until arrow keys are used, the hover-driven highlight stays hidden and Enter pastes the newest entry.
    let keyboardNavigating = $state(false)
    let chosen: KeiClipboardEntry | null = null

    const filtered = $derived.by(() => {
        const needle = query.trim().toLocaleLowerCase()
        return needle
            ? keiClipboard.entries.filter(entry => entry.text.toLocaleLowerCase().includes(needle))
            : keiClipboard.entries
    })
    const hasUnpinned = $derived(keiClipboard.entries.some(entry => !entry.pinned))
    const relativeTime = $derived(new Intl.RelativeTimeFormat(navigator.language, { numeric: 'auto' }))

    $effect(() => {
        if (!keiClipboardPicker.open) return
        query = ''
        highlightedId = ''
        keyboardNavigating = false
        chosen = null
    })

    function formatAge(createdAt: number): string {
        const seconds = Math.round((createdAt - Date.now()) / 1000)
        const steps: [Intl.RelativeTimeFormatUnit, number][] = [
            ['second', 60],
            ['minute', 60],
            ['hour', 24],
            ['day', 7],
            ['week', 5],
            ['month', 12],
        ]
        let value = seconds
        for (const [unit, size] of steps) {
            if (Math.abs(value) < size) return relativeTime.format(value, unit)
            value = Math.round(value / size)
        }
        return relativeTime.format(value, 'year')
    }

    function choose(entry: KeiClipboardEntry) {
        chosen = entry
        keiClipboardPicker.open = false
    }

    async function copyToSystem(entry: KeiClipboardEntry) {
        try {
            await writeSystemClipboard(entry.text)
            notifySuccess(language.copiedToSystemClipboard)
        } catch (error) {
            notifyError(error)
        }
    }

    function handleRowActionKeydown(event: KeyboardEvent) {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
        // Command would move its own highlight while focus stayed on this row's button.
        event.stopPropagation()
        const next = focusAdjacentRow(event, '[data-kei-clipboard-row]', { sameControl: true })
        if (!next?.dataset.entryId) return
        highlightedId = next.dataset.entryId
        keyboardNavigating = true
    }

    function handleSearchKeydown(event: KeyboardEvent) {
        if (event.isComposing) return
        if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !keyboardNavigating) {
            event.preventDefault()
            event.stopPropagation()
            keyboardNavigating = true
        } else if (event.key === 'Enter' && !keyboardNavigating) {
            event.preventDefault()
            event.stopPropagation()
            if (filtered[0]) choose(filtered[0])
        } else if (event.key === 'Delete' && event.shiftKey && keyboardNavigating) {
            const index = filtered.findIndex(item => item.id === highlightedId)
            if (index < 0) return
            event.preventDefault()
            const entry = filtered[index]
            highlightedId = (filtered[index + 1] ?? filtered[index - 1])?.id ?? ''
            removeKeiClipboardEntry(entry)
        }
    }
</script>

<Dialog
    bind:open={keiClipboardPicker.open}
    size="lg"
    ariaLabel={language.keiClipboardHistory}
    contentClass="max-h-[80dvh] gap-3"
    bodyClass="flex min-h-0 flex-col gap-3"
    onCloseAutoFocus={event => {
        event.preventDefault()
        applyKeiClipboardChoice(chosen)
        chosen = null
    }}
>
    {#snippet title()}{language.keiClipboardHistory}{/snippet}

    <Command.Root
        shouldFilter={false}
        loop
        bind:value={highlightedId}
        label={language.keiClipboardHistory}
        class="flex min-h-0 flex-col gap-3"
    >
        <label class="risu-field-border flex items-center gap-2 rounded-md px-3 py-2">
            <SearchIcon size={16} class="shrink-0 text-subtext" />
            <Command.Input
                class="min-w-0 flex-1 bg-transparent text-maintext outline-none placeholder:text-subtext"
                placeholder={language.keiClipboardSearch}
                aria-label={language.keiClipboardSearch}
                bind:value={query}
                onkeydown={handleSearchKeydown}
            />
        </label>

        <Command.List
            class="min-h-24 overflow-y-auto"
            onpointermove={() => {
                keyboardNavigating = false
            }}
            onkeydown={handleRowActionKeydown}
        >
            <Command.Viewport class="flex flex-col gap-1.5">
                {#each filtered as entry (entry.id)}
                    <div
                        data-kei-clipboard-row
                        data-entry-id={entry.id}
                        class="risu-interactive-surface group flex items-start gap-2 rounded-md border border-darkborderc px-3 py-2"
                        data-selected={keyboardNavigating && highlightedId === entry.id}
                    >
                        <Command.Item
                            value={entry.id}
                            onSelect={() => choose(entry)}
                            class="min-w-0 flex-1 cursor-pointer"
                        >
                            <p class="line-clamp-3 whitespace-pre-wrap break-words text-sm text-maintext">
                                {entry.text}
                            </p>
                            <p class="mt-1 flex items-center gap-1 text-xs text-subtext">
                                {#if entry.pinned}<PinIcon size={12} />{/if}
                                <span>{formatAge(entry.createdAt)}</span>
                                <span aria-hidden="true">·</span>
                                <span>{entry.text.length.toLocaleString()}</span>
                            </p>
                        </Command.Item>
                        <IconButtonGroup
                            size="sm"
                            className="-mr-1 shrink-0 opacity-70 group-hover:opacity-100"
                            onkeydown={(event: KeyboardEvent) => {
                                if (event.key === 'Enter') event.stopPropagation()
                            }}
                        >
                            <IconButton
                                title={language.keiClipboardCopyToSystem}
                                onclick={() => {
                                    void copyToSystem(entry)
                                }}
                            >
                                <ClipboardCopyIcon />
                            </IconButton>
                            <IconButton
                                title={entry.pinned ? language.keiClipboardUnpin : language.keiClipboardPin}
                                active={entry.pinned}
                                onclick={() => pinKeiClipboardEntry(entry, !entry.pinned)}
                            >
                                {#if entry.pinned}<PinOffIcon />{:else}<PinIcon />{/if}
                            </IconButton>
                            <IconButton
                                tone="destructive"
                                title={language.delete}
                                onclick={() => removeKeiClipboardEntry(entry)}
                            >
                                <Trash2Icon />
                            </IconButton>
                        </IconButtonGroup>
                    </div>
                {:else}
                    <p class="px-1 py-6 text-center text-sm text-subtext">{language.keiClipboardEmpty}</p>
                {/each}
            </Command.Viewport>
        </Command.List>
    </Command.Root>

    {#snippet footer()}
        <div class="flex w-full flex-wrap items-center justify-between gap-2">
            <span class="hidden text-xs text-subtext sm:inline">{language.keiClipboardHint}</span>
            <Button
                variant="outline"
                size="sm"
                disabled={!hasUnpinned}
                onclick={async () => {
                    if (await alertConfirm(language.keiClipboardClearConfirm)) clearKeiClipboard()
                }}
            >
                {language.keiClipboardClear}
            </Button>
        </div>
    {/snippet}
</Dialog>
