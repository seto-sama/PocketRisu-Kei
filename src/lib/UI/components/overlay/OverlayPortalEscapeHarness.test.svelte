<script lang="ts">
    import OverlayPortal from './OverlayPortal.svelte'

    const {
        onEscape,
        onOuterClose,
        onInnerClose,
    }: {
        onEscape?: () => void
        onOuterClose?: () => void
        onInnerClose?: () => void
    } = $props()
    let outerOpen = $state(true)
    let innerOpen = $state(true)
</script>

{#if onEscape}
    <OverlayPortal {onEscape}>
        <input data-testid="overlay-input" onkeydown={event => event.stopPropagation()} />
    </OverlayPortal>
{:else}
    {#if outerOpen}
        <OverlayPortal
            onEscape={() => {
                outerOpen = false
                onOuterClose?.()
            }}
        >
            <div data-testid="outer-overlay">
                {#if innerOpen}
                    <OverlayPortal
                        onEscape={() => {
                            innerOpen = false
                            onInnerClose?.()
                        }}
                    >
                        <div data-testid="inner-overlay"></div>
                    </OverlayPortal>
                {/if}
            </div>
        </OverlayPortal>
    {/if}
{/if}
