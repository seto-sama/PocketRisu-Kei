<script lang="ts" module>
    export type IconButtonSize = 'xs' | 'sm' | 'default' | 'lg' | 'xl'
    export type IconButtonTone = 'default' | 'destructive'
    export type IconButtonActiveColor = 'maintext' | 'primary' | 'scoped'
    export const iconButtonSizeValues: Record<
        IconButtonSize,
        {
            icon: number
            cell: number
            labelGap: number
            labelPadding: number
        }
    > = {
        xs: { icon: 12, cell: 16, labelGap: 3, labelPadding: 2 },
        sm: { icon: 16, cell: 64 / 3, labelGap: 4, labelPadding: 8 / 3 },
        default: { icon: 18, cell: 24, labelGap: 4.5, labelPadding: 3 },
        lg: { icon: 20, cell: 80 / 3, labelGap: 5, labelPadding: 10 / 3 },
        xl: { icon: 24, cell: 32, labelGap: 6, labelPadding: 4 },
    }

    // Bare SVGs lack cell padding; inset the group's outer edge without changing hit targets.
    export function iconButtonEdgeInset(size: IconButtonSize): number {
        const values = iconButtonSizeValues[size]
        return (values.cell - values.icon) / 2
    }
</script>

<script lang="ts">
    import type { Component, ComponentProps, Snippet } from 'svelte'
    import type { HTMLButtonAttributes } from 'svelte/elements'
    import { cn } from 'src/lib/utils'
    import Tooltip from './Tooltip.svelte'

    type Props = HTMLButtonAttributes & {
        size?: IconButtonSize
        tone?: IconButtonTone
        active?: boolean
        activeColor?: IconButtonActiveColor
        expanded?: boolean
        tooltipSide?: ComponentProps<typeof Tooltip>['side']
        className?: string
        icon?: Component
        iconProps?: Record<string, unknown>
        children?: Snippet
    }

    let {
        size,
        tone = 'default',
        active = false,
        activeColor = 'maintext',
        expanded = false,
        tooltipSide,
        class: classAttr = '',
        className = '',
        type = 'button',
        title,
        'aria-label': ariaLabel,
        style,
        icon: Icon,
        iconProps = {},
        children,
        ...rest
    }: Props = $props()

    const classes = $derived(
        cn(
            'inline-flex shrink-0 items-center justify-center rounded-md border border-transparent text-subtext transition-colors disabled:pointer-events-none disabled:opacity-30',
            tone === 'destructive' ? 'risu-interactive-danger' : 'risu-interactive-accent',
            active &&
                (activeColor === 'primary'
                    ? 'text-primary'
                    : activeColor === 'scoped'
                      ? 'text-scoped'
                      : 'text-maintext'),
            classAttr,
            className,
        ),
    )
    const inlineStyle = $derived(
        [
            size
                ? `--icon-size:${iconButtonSizeValues[size].icon}px;--icon-cell-size:${iconButtonSizeValues[size].cell}px;--icon-label-gap:${iconButtonSizeValues[size].labelGap}px;--icon-label-padding:${iconButtonSizeValues[size].labelPadding}px`
                : '',
            typeof style === 'string' ? style : '',
        ]
            .filter(Boolean)
            .join(';'),
    )
</script>

{#snippet button(tooltipProps: Record<string, unknown> = {})}
    <button
        {...tooltipProps}
        {type}
        class={classes}
        style={inlineStyle || undefined}
        data-icon-button
        data-icon-size={size}
        data-expanded={expanded}
        aria-label={ariaLabel ?? title}
        {...rest}
    >
        {#if Icon}<Icon aria-hidden="true" {...iconProps} />{/if}
        {@render children?.()}
    </button>
{/snippet}

{#if title}
    <Tooltip size="compact" side={tooltipSide} arrow={false}>
        {#snippet trigger(props)}
            {@render button(props)}
        {/snippet}
        <span class="risu-plain-text">{title}</span>
    </Tooltip>
{:else}
    {@render button()}
{/if}

<style>
    button {
        width: var(--icon-cell-size, 24px);
        height: var(--icon-cell-size, 24px);
    }

    button :global(svg) {
        width: var(--icon-size, 18px);
        height: var(--icon-size, 18px);
    }

    button[data-expanded='true'] {
        width: auto;
        gap: var(--icon-label-gap, 4.5px);
        padding-inline: var(--icon-label-padding, 3px);
    }
</style>
