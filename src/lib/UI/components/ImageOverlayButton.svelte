<script lang="ts">
    import type { Component } from 'svelte'
    import { cn } from 'src/lib/utils'
    import Tooltip from './Tooltip.svelte'

    let {
        label,
        icon: Icon,
        onclick,
        iconSize = 12,
        tone = 'default',
        pressed,
        className = '',
    }: {
        label: string
        icon: Component<{ size?: number; 'aria-hidden'?: boolean }>
        onclick: () => void
        iconSize?: number
        tone?: 'default' | 'destructive'
        pressed?: boolean
        className?: string
    } = $props()
</script>

<Tooltip size="compact">
    {#snippet trigger(props)}
        <button
            {...props}
            type="button"
            class={cn(
                'flex size-6 items-center justify-center rounded transition-colors',
                tone === 'destructive'
                    ? 'bg-danger/30 text-themewhite hover:bg-danger/70'
                    : pressed
                      ? 'bg-primary text-on-primary hover:bg-primary/80'
                      : 'bg-selected/70 text-maintext hover:bg-lightborderc',
                className,
            )}
            aria-pressed={pressed}
            onclick={event => {
                event.stopPropagation()
                onclick()
            }}
            aria-label={label}
        >
            <Icon size={iconSize} aria-hidden={true} />
        </button>
    {/snippet}
    {label}
</Tooltip>
