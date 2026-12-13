<script lang="ts">
    import { Tabs, mergeProps } from 'bits-ui';
    import { cn } from 'src/lib/utils';
    import Tooltip from './Tooltip.svelte';
    import type { Snippet } from 'svelte';
    import MiniSettingsPopup from './MiniSettingsPopup.svelte';

    interface Tab {
        label: string;
        value: number;
        description?: string;
        contextMenu?: Snippet;
        onContextMenuOpen?: () => void;
    }

    let {
        tabs,
        selected = $bindable(0),
        className = '',
        control,
    }: {
        tabs: Tab[];
        selected?: number;
        className?: string;
        control?: Snippet;
    } = $props();
</script>

{#snippet tabContent(tab: Tab)}
    {#if tab.description}
        <Tooltip>
            {#snippet trigger(props)}
                {@render tabButton(tab, props)}
            {/snippet}
            <span class="risu-plain-text">{tab.description}</span>
        </Tooltip>
    {:else}
        {@render tabButton(tab)}
    {/if}
{/snippet}

{#snippet tabButton(tab: Tab, props: Record<string, unknown> = {})}
    <Tabs.Trigger value={String(tab.value)}>
        {#snippet child({ props: tabProps })}
            <button
                {...mergeProps(props, tabProps)}
                class="relative px-4 py-2 text-sm whitespace-nowrap shrink-0 transition-colors
                    {selected === tab.value
                        ? 'text-maintext'
                        : 'text-subtext risu-interactive-foreground'}"
            >
                {tab.label}
                {#if selected === tab.value}
                    <span class="absolute bottom-0 left-0 right-0 h-0.5 bg-primary"></span>
                {/if}
            </button>
        {/snippet}
    </Tabs.Trigger>
{/snippet}

<Tabs.Root
    value={String(selected)}
    onValueChange={(value) => selected = Number(value)}
    activationMode="manual"
    class={cn("flex w-full items-center gap-2 border-b border-darkborderc mb-4", className)}
>
    <Tabs.List class="setting-tabs flex min-w-0 flex-1 overflow-x-auto">
        {#each tabs as tab}
            {#if tab.contextMenu}
                <MiniSettingsPopup onOpen={tab.onContextMenuOpen}>
                    {#snippet trigger()}
                        {@render tabContent(tab)}
                    {/snippet}
                    {@render tab.contextMenu()}
                </MiniSettingsPopup>
            {:else}
                {@render tabContent(tab)}
            {/if}
        {/each}
    </Tabs.List>
    {#if control}
        <div class="flex shrink-0 items-center">{@render control()}</div>
    {/if}
</Tabs.Root>

<style>
    .setting-tabs {
        scrollbar-width: none;
        -ms-overflow-style: none;
    }
    .setting-tabs::-webkit-scrollbar {
        display: none;
    }
</style>
