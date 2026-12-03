<script lang="ts">
    import type { Component, Snippet } from 'svelte';
    import Button from '../../UI/components/Button.svelte';
    import Badge from '../../UI/components/Badge.svelte';
    import { Collapsible } from 'bits-ui';
    import { ChevronDownIcon, FilterIcon } from '@lucide/svelte';
    import { language } from 'src/lang';
    import SettingRow from './SettingRow.svelte';
    import { cn, isEventFromInteractiveChild } from 'src/lib/utils';

    let {
        variant,
        title,
        description,
        first = false,
        stacked = false,
        framed = false,
        embedded = false,
        interactive = false,
        inlineRenameRow = false,
        shownCount = 0,
        totalCount = 0,
        loading = false,
        loadingLabel,
        error,
        onclick,
        onkeydown,
        open = $bindable(false),
        activeCount = 0,
        clearLabel,
        onClear,
        className = '',
        actionLabel,
        onAction,
        actionDisabled = false,
        actionVariant = 'outline',
        actionSize = 'sm',
        actionIcon,
        actionFilePicker = false,
        actions = [],
        control,
        children,
    }: {
        variant: 'section' | 'row' | 'panel' | 'action' | 'search' | 'filter' | 'status' | 'list' | 'item';
        title?: string;
        description?: string;
        first?: boolean;
        stacked?: boolean;
        framed?: boolean;
        embedded?: boolean;
        interactive?: boolean;
        inlineRenameRow?: boolean;
        shownCount?: number;
        totalCount?: number;
        loading?: boolean;
        loadingLabel?: string;
        error?: string | null;
        onclick?: (event: MouseEvent) => void;
        onkeydown?: (event: KeyboardEvent) => void;
        open?: boolean;
        activeCount?: number;
        clearLabel?: string;
        onClear?: () => void;
        className?: string;
        /** Convenience API for the common settings action buttons. */
        actionLabel?: string;
        onAction?: () => void | Promise<void>;
        actionDisabled?: boolean;
        actionVariant?: 'outline' | 'primary' | 'destructive';
        actionSize?: 'default' | 'sm';
        actionIcon?: Component<{ size?: number }>;
        /** Marks the action as a file picker so right-click opens the other file source. */
        actionFilePicker?: boolean;
        actions?: Array<{
            label: string;
            onclick: () => void | Promise<void>;
            variant?: 'outline' | 'primary' | 'destructive';
            size?: 'default' | 'sm';
            disabled?: boolean;
            icon?: Component<{ size?: number }>;
            filePicker?: boolean;
        }>;
        control?: Snippet;
        children?: Snippet;
    } = $props();

    function handleInteractiveClick(event: MouseEvent) {
        if (isEventFromInteractiveChild(event)) return;
        onclick?.(event);
    }

    function handleInteractiveKeydown(event: KeyboardEvent) {
        if (isEventFromInteractiveChild(event)) return;
        onkeydown?.(event);
    }
</script>

{#if variant === 'panel'}
    <div class="border border-darkborderc bg-darkbg/40 rounded-md p-4 mb-4 {className}">
        {@render children?.()}
    </div>
{:else if variant === 'item'}
    {#if interactive}
        <div
            class="flex w-full items-center gap-3 px-3 py-2 cursor-pointer risu-interactive-surface {className}"
            data-inline-rename-row={inlineRenameRow ? '' : undefined}
            role="button"
            tabindex="0"
            onclick={handleInteractiveClick}
            onkeydown={handleInteractiveKeydown}
        >
            {@render children?.()}
            {#if control}<div class="flex items-center gap-2 shrink-0">{@render control()}</div>{/if}
        </div>
    {:else}
        <div
            class="flex w-full items-center gap-3 px-3 py-2 {className}"
            data-inline-rename-row={inlineRenameRow ? '' : undefined}
        >
            {@render children?.()}
            {#if control}<div class="flex items-center gap-2 shrink-0">{@render control()}</div>{/if}
        </div>
    {/if}
{:else if variant === 'list'}
    <div
        class="flex flex-col bg-darkbg/30 overflow-hidden divide-y divide-darkborderc/50 {className}"
        class:border={!embedded}
        class:border-darkborderc={!embedded}
        class:rounded-md={!embedded}
    >
        {@render children?.()}
    </div>
{:else if variant === 'status'}
    <div class="text-subtext text-xs flex items-center gap-2 {framed ? 'px-3 py-2 border-b border-darkborderc/50 bg-darkbg/30' : 'mb-2'} {className}">
        {#if loading}
            <span>{loadingLabel ?? language.systemLogsLoading}</span>
        {:else if error}
            <span class="text-danger">{error}</span>
        {:else}
            <span>{language.systemLogsFiltered(shownCount, totalCount)}</span>
        {/if}
    </div>
{:else if variant === 'filter'}
    <Collapsible.Root bind:open>
        <div class="flex items-center justify-between gap-2 min-h-8">
            <Collapsible.Trigger class="group flex items-center gap-1 text-subtext risu-interactive-foreground text-sm transition-colors">
                <FilterIcon size={12} />
                <span>{title}</span>
                {#if activeCount > 0}<Badge variant="secondary" className="ml-1 leading-none">{activeCount}</Badge>{/if}
                <ChevronDownIcon size={16} class="transition-transform group-data-[state=closed]:-rotate-90" />
            </Collapsible.Trigger>
            {#if (activeCount > 0 && clearLabel && onClear) || control}
                <div class="flex items-center gap-2 shrink-0">
                    {#if activeCount > 0 && clearLabel && onClear}
                        <button class="text-subtext risu-interactive-foreground text-xs cursor-pointer" onclick={onClear}>{clearLabel}</button>
                    {/if}
                    {#if control}{@render control()}{/if}
                </div>
            {/if}
        </div>
        <Collapsible.Content>
            <div class="pt-2 {className}">{@render children?.()}</div>
        </Collapsible.Content>
    </Collapsible.Root>
{:else if variant === 'search'}
    <div class="flex gap-2 items-stretch {framed ? 'p-2 border-b border-darkborderc/50 bg-darkbg/30' : ''} {className}">
        <div class="flex-1 min-w-0 [&>*]:w-full">{@render children?.()}</div>
        {#if control}<div class="flex items-center gap-2 shrink-0">{@render control()}</div>{/if}
    </div>
{:else if variant === 'action'}
    <div class="flex items-center justify-between gap-3 p-3 border border-darkborderc/50 rounded-md bg-lightbg/50 {className}">
        <div class="flex flex-col min-w-0 flex-1">
            <span class="text-maintext text-sm font-medium">{title}</span>
            {#if description}
                <span class="text-subtext text-xs leading-relaxed mt-0.5 risu-plain-text">{description}</span>
            {/if}
        </div>
        <div class="shrink-0">
            {#if control}
                {@render control()}
            {:else if actions.length > 0}
                <div class="flex items-center gap-2 flex-wrap justify-end">
                    {#each actions as action}
                        <Button variant={action.variant ?? 'outline'} size={action.size ?? 'sm'} onclick={action.onclick} disabled={action.disabled} data-file-picker={action.filePicker || undefined}>
                            {#if action.icon}
                                {const ActionIcon = $derived(action.icon)}
                                <ActionIcon />
                            {/if}
                            {action.label}
                        </Button>
                    {/each}
                </div>
            {:else if actionLabel && onAction}
                <Button variant={actionVariant} size={actionSize} onclick={onAction} disabled={actionDisabled} data-file-picker={actionFilePicker || undefined}>
                    {#if actionIcon}
                        {const ActionIcon = $derived(actionIcon)}
                        <ActionIcon />
                    {/if}
                    {actionLabel}
                </Button>
            {/if}
        </div>
    </div>
{:else if variant === 'section'}
    <section class={cn(!embedded && (first ? 'mt-2' : 'mt-8'), className)}>
        {#if title}<h3 class="text-base font-bold mb-1">{title}</h3>{/if}
        {@render children?.()}
    </section>
{:else}
    <SettingRow {title} {description} {stacked} {className}>
        {#snippet control()}
            {#if stacked}
                {@render children?.()}
            {:else if control}
                {@render control()}
            {:else if actions.length > 0}
                <div class="flex items-center gap-2 flex-wrap justify-end">
                    {#each actions as action}
                        <Button variant={action.variant ?? 'outline'} size={action.size ?? 'sm'} onclick={action.onclick} disabled={action.disabled} data-file-picker={action.filePicker || undefined}>
                            {#if action.icon}
                                {const ActionIcon = $derived(action.icon)}
                                <ActionIcon />
                            {/if}
                            {action.label}
                        </Button>
                    {/each}
                </div>
            {:else if actionLabel && onAction}
                <Button variant={actionVariant} size={actionSize} onclick={onAction} disabled={actionDisabled} data-file-picker={actionFilePicker || undefined}>
                    {#if actionIcon}
                        {const ActionIcon = $derived(actionIcon)}
                        <ActionIcon />
                    {/if}
                    {actionLabel}
                </Button>
            {/if}
        {/snippet}
    </SettingRow>
{/if}
