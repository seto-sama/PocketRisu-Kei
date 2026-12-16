<script lang="ts">
    import { overlayState } from 'src/ts/stores.svelte'
    import OverlayPortal from '../UI/components/overlay/OverlayPortal.svelte'

    let isExpanded = $state(false)

    const toggleExpand = () => {
        isExpanded = !isExpanded
    }
</script>

<OverlayPortal>
    {#if isExpanded}
        <div class="risu-layer-overlay fixed inset-0 flex h-dvh justify-center items-center pointer-events-none">
            <button
                class="bg-darkbg p-4 break-any rounded-md flex flex-col max-w-3xl max-h-full overflow-y-auto transition-opacity duration-300 pointer-events-auto"
                type="button"
                onclick={toggleExpand}
            >
                <span class="mb-6 text-left text-subtext text-sm">{overlayState.hypaV3Progress.msg || ''}</span>
                <div class="w-full min-w-64 md:min-w-138 h-2 bg-darkbg border border-darkborderc rounded-md">
                    <div class="h-full bg-linear-to-r risu-saving-gradient saving-animation transition-[width]"></div>
                </div>
                <span class="w-full mt-6 text-center text-subtext text-sm">
                    {overlayState.hypaV3Progress.subMsg || ''}
                </span>
            </button>
        </div>
    {:else}
        <button
            class="risu-layer-overlay fixed top-4 right-4 bg-darkbg p-2 rounded-full shadow-lg transition-all duration-300 flex items-center justify-center"
            type="button"
            style="opacity: 0.8;"
            onclick={toggleExpand}
            onmouseenter={e => (e.currentTarget.style.opacity = '1')}
            onmouseleave={e => (e.currentTarget.style.opacity = '0.8')}
        >
            <div class="w-8 h-8 relative">
                <div class="absolute inset-0 border-t-2 border-danger rounded-full animate-spin"></div>
                <div class="absolute inset-1 flex items-center justify-center text-xs text-maintext">
                    {overlayState.hypaV3Progress.miniMsg || ''}
                </div>
            </div>
        </button>
    {/if}
</OverlayPortal>
