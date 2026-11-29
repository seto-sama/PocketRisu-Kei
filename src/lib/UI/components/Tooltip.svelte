<script lang="ts">
    import { Tooltip } from 'bits-ui'
    import type { Snippet } from 'svelte'
    import { createAttachmentKey } from 'svelte/attachments'
    import { cn } from 'src/lib/utils'
    import { longpress } from 'src/ts/gui/longtouch'
    import { provideOverlayLayer } from 'src/ts/gui/overlayLayer.svelte'
    import OverlayLayerRoot from './overlay/OverlayLayerRoot.svelte'

    interface Props {
        trigger: Snippet<[Record<string, unknown>]>
        children?: Snippet
        className?: string
        delayDuration?: number
        sideOffset?: number
        collisionPadding?: number
        side?: 'top' | 'right' | 'bottom' | 'left'
        arrow?: boolean
        disabled?: boolean
        overflowOnly?: boolean
        clickToOpen?: boolean
        longPressToOpen?: boolean
        variant?: 'solid' | 'glass'
        size?: 'default' | 'compact'
    }

    let {
        trigger,
        children,
        className = '',
        delayDuration = 300,
        sideOffset = 4,
        collisionPadding = 8,
        side,
        arrow,
        disabled = false,
        overflowOnly = false,
        clickToOpen = false,
        longPressToOpen = true,
        variant = 'solid',
        size = 'default',
    }: Props = $props()

    let open = $state(false)
    let pinned = $state(false)
    let triggerNode = $state<HTMLElement | null>(null)
    let contentNode = $state<HTMLElement | null>(null)
    const interactionKey = createAttachmentKey()

    function close() {
        pinned = false
        open = false
    }

    function canOpen() {
        return !overflowOnly || !!triggerNode && triggerNode.scrollWidth > triggerNode.clientWidth
    }

    function setOpen(value: boolean) {
        if (!pinned) open = value && canOpen()
    }

    function pinOpen() {
        if (!canOpen()) return
        pinned = true
        open = true
    }

    function attachInteraction(node: HTMLElement) {
        if (disabled) return
        const stopLongPress = !clickToOpen && longPressToOpen
            ? longpress(pinOpen, { pointerTypes: ['touch', 'pen'], preventClick: true })(node)
            : undefined
        function handleClick(event: MouseEvent) {
            if (clickToOpen) {
                event.preventDefault()
                event.stopPropagation()
                if (pinned) close()
                else pinOpen()
            } else if (pinned) close()
        }
        node.addEventListener('click', handleClick, true)
        return () => {
            if (stopLongPress) stopLongPress()
            node.removeEventListener('click', handleClick, true)
        }
    }

    $effect(() => {
        if (disabled) close()
    })

    $effect(() => {
        if (!pinned || !triggerNode) return
        const node = triggerNode
        const doc = node.ownerDocument
        function handleOutsidePress(event: PointerEvent) {
            const target = event.target
            if (target instanceof Node && !node.contains(target) && !contentNode?.contains(target)) close()
        }
        doc.addEventListener('pointerdown', handleOutsidePress, true)
        return () => doc.removeEventListener('pointerdown', handleOutsidePress, true)
    })

    provideOverlayLayer(() => open)

    const hasArrow = $derived(arrow ?? (side !== undefined))

    const contentClass = $derived(
        cn(
            'tooltip-bubble risu-layer-overlay',
            hasArrow && 'tooltip-arrow',
            variant === 'solid' && 'tooltip-solid',
            variant === 'glass' && 'tooltip-glass',
            size === 'compact' && 'tooltip-compact',
        ),
    )

    const panelClass = $derived(
        cn(
            'max-w-[min(24rem,calc(100vw-1rem))] max-h-[min(20rem,calc(100dvh-1rem))] overflow-y-auto break-keep risu-plain-text text-maintext',
            size === 'default' && 'px-3 py-2 text-xs leading-relaxed',
            size === 'compact' && 'px-2 py-1 text-[11px] leading-tight',
            className,
        ),
    )
</script>

<Tooltip.Provider {delayDuration}>
    <Tooltip.Root bind:open={() => open, setOpen} {disabled} disableCloseOnTriggerClick={clickToOpen || pinned} ignoreNonKeyboardFocus>
        <Tooltip.Trigger bind:ref={triggerNode}>
            {#snippet child({ props })}
                {@render trigger({ ...props, [interactionKey]: attachInteraction })}
            {/snippet}
        </Tooltip.Trigger>

        <Tooltip.Portal>
            <OverlayLayerRoot interactive>
                <Tooltip.Content
                    bind:ref={contentNode}
                    class={contentClass}
                    {sideOffset}
                    {collisionPadding}
                    {side}
                    onEscapeKeydown={(event) => {
                        event.preventDefault()
                        close()
                    }}
                >
                    <div class={panelClass}>
                        {@render children?.()}
                    </div>
                </Tooltip.Content>
            </OverlayLayerRoot>
        </Tooltip.Portal>
    </Tooltip.Root>
</Tooltip.Provider>

<style>
    @media (pointer: coarse) {
        :global([data-tooltip-trigger]) {
            -webkit-touch-callout: none;
            user-select: none;
        }
    }

    :global(.tooltip-bubble) {
        --tooltip-arrow-depth: 7px;
        --tooltip-arrow-half-width: 6px;

        overflow: visible;
        border-radius: 0.375rem;
    }

    :global(.tooltip-bubble.tooltip-solid) {
        background: var(--risu-theme-darkbg);
        border: 1px solid var(--risu-theme-darkborderc);
        box-shadow:
            0 10px 15px -3px rgb(0 0 0 / 0.1),
            0 4px 6px -4px rgb(0 0 0 / 0.1);
    }

    :global(.tooltip-bubble.tooltip-compact) {
        border-radius: 0.25rem;
    }

    :global(.tooltip-bubble.tooltip-glass) {
        background: color-mix(
            in srgb,
            var(--risu-theme-darkbg) 75%,
            transparent
        );
        -webkit-backdrop-filter: blur(4px);
        backdrop-filter: blur(4px);
    }

    :global(.tooltip-bubble.tooltip-arrow[data-side='right']) {
        padding-left: var(--tooltip-arrow-depth);
        clip-path: polygon(
            var(--tooltip-arrow-depth) 0,
            100% 0,
            100% 100%,
            var(--tooltip-arrow-depth) 100%,
            var(--tooltip-arrow-depth) calc(50% + var(--tooltip-arrow-half-width)),
            0 50%,
            var(--tooltip-arrow-depth) calc(50% - var(--tooltip-arrow-half-width))
        );
    }

    :global(.tooltip-bubble.tooltip-arrow[data-side='left']) {
        padding-right: var(--tooltip-arrow-depth);
        clip-path: polygon(
            0 0,
            calc(100% - var(--tooltip-arrow-depth)) 0,
            calc(100% - var(--tooltip-arrow-depth)) calc(50% - var(--tooltip-arrow-half-width)),
            100% 50%,
            calc(100% - var(--tooltip-arrow-depth)) calc(50% + var(--tooltip-arrow-half-width)),
            calc(100% - var(--tooltip-arrow-depth)) 100%,
            0 100%
        );
    }

    :global(.tooltip-bubble.tooltip-arrow[data-side='bottom']) {
        padding-top: var(--tooltip-arrow-depth);
        clip-path: polygon(
            0 var(--tooltip-arrow-depth),
            calc(50% - var(--tooltip-arrow-half-width)) var(--tooltip-arrow-depth),
            50% 0,
            calc(50% + var(--tooltip-arrow-half-width)) var(--tooltip-arrow-depth),
            100% var(--tooltip-arrow-depth),
            100% 100%,
            0 100%
        );
    }

    :global(.tooltip-bubble.tooltip-arrow[data-side='top']) {
        padding-bottom: var(--tooltip-arrow-depth);
        clip-path: polygon(
            0 0,
            100% 0,
            100% calc(100% - var(--tooltip-arrow-depth)),
            calc(50% + var(--tooltip-arrow-half-width)) calc(100% - var(--tooltip-arrow-depth)),
            50% 100%,
            calc(50% - var(--tooltip-arrow-half-width)) calc(100% - var(--tooltip-arrow-depth)),
            0 calc(100% - var(--tooltip-arrow-depth))
        );
    }
</style>
