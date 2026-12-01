<script lang="ts">
    import type { Snippet } from 'svelte';
    import { cn } from 'src/lib/utils';
    import { language } from 'src/lang';
    import Help from 'src/lib/Others/Help.svelte';

    interface Props {
        title?: string;
        description?: string;
        stacked?: boolean;
        compact?: boolean;
        helpKey?: keyof typeof language.help;
        className?: string;
        settingId?: string;
        control?: Snippet;
    }

    let {
        title,
        description,
        stacked = false,
        compact = false,
        helpKey,
        className = '',
        settingId,
        control,
    }: Props = $props();

    const helpIcon = $derived(compact && !!helpKey);
</script>

<div
    class={cn('py-3 border-t border-darkborderc', compact && !stacked && 'max-md:flex-wrap max-md:gap-y-2', className)}
    class:flex={!stacked}
    class:items-center={!stacked}
    class:justify-between={!stacked}
    class:gap-3={!stacked}
    data-setting-id={settingId}
>
    <div class="flex flex-col min-w-0">
        <span class="text-sm text-maintext">
            {title}{#if helpIcon}<span class="md:hidden"><Help key={helpKey!} name={title} /></span>{/if}
        </span>
        {#if description}
            <p class={cn('text-xs text-subtext mt-0.5 risu-plain-text', helpIcon && 'max-md:hidden')}>{description}</p>
        {/if}
    </div>
    {#if stacked}
        <div class="mt-2">{@render control?.()}</div>
    {:else}
        <div class="flex items-center shrink-0 ml-auto">{@render control?.()}</div>
    {/if}
</div>
