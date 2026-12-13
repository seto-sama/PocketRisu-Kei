<script lang="ts" module>
    export type AccordionVariant = 'card' | 'plain' | 'indent';
</script>

<script lang="ts">
    import { Collapsible } from 'bits-ui';
    import { ChevronDownIcon } from '@lucide/svelte';
    import { cn } from 'src/lib/utils';
    import type { Snippet } from 'svelte';

    interface Props {
        name?: string;
        variant?: AccordionVariant;
        open?: boolean;
        disabled?: boolean;
        trigger?: Snippet;
        extras?: Snippet;
        children?: Snippet;
        class?: string;
        bodyClass?: string;
    }

    let {
        name = '',
        variant = 'card',
        open = $bindable(false),
        disabled = false,
        trigger,
        extras,
        children,
        class: className = '',
        bodyClass = '',
    }: Props = $props();

    const wrapperClass = $derived(
        variant === 'card'
            ? 'border border-darkborderc rounded-md overflow-hidden'
            : 'flex flex-col'
    );

    const bodyInnerClass = $derived(
        variant === 'card'
            ? 'border-t border-darkborderc p-2'
            : variant === 'indent'
                ? 'ml-3 pl-3 border-l border-darkborderc py-1'
                : ''
    );

    const triggerBase =
        'h-10 inline-flex items-center gap-2 border border-transparent text-base font-medium text-left ' +
        'disabled:opacity-50 disabled:pointer-events-none';
</script>

{#snippet label()}
    {#if trigger}
        {@render trigger()}
    {:else}
        <span class="truncate">{name}</span>
    {/if}
{/snippet}

{#snippet chevron()}
    <ChevronDownIcon
        size={16}
        class={cn('shrink-0 transition-transform duration-150', open && 'rotate-180')}
    />
{/snippet}

<Collapsible.Root bind:open {disabled} class={cn(wrapperClass, className)}>
    <div class="flex items-stretch transition-colors risu-interactive-surface">
        {#if extras}
            <Collapsible.Trigger class={cn(triggerBase, 'min-w-0 pl-3 pr-0')}>
                {@render label()}
            </Collapsible.Trigger>
            <div class="pl-1 flex items-center shrink-0 [&_[data-risu-help]]:ml-0">
                {@render extras()}
            </div>
            <Collapsible.Trigger
                aria-label={name}
                class="h-10 min-w-8 flex flex-1 items-center justify-end pl-2 pr-3 disabled:pointer-events-none disabled:opacity-50"
            >
                {@render chevron()}
            </Collapsible.Trigger>
        {:else}
            <Collapsible.Trigger class={cn(triggerBase, 'flex-1 min-w-0 justify-between px-3')}>
                <span class="flex-1 inline-flex items-center gap-2 min-w-0">
                    {@render label()}
                </span>
                {@render chevron()}
            </Collapsible.Trigger>
        {/if}
    </div>
    <Collapsible.Content>
        <div class={cn(bodyInnerClass, bodyClass)}>
            {@render children?.()}
        </div>
    </Collapsible.Content>
</Collapsible.Root>
