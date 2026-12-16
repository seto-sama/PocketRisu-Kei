<script lang="ts">
    import { ArrowLeftIcon, ArrowRightIcon } from '@lucide/svelte'
    import { DynamicGUI, uiState } from 'src/ts/stores.svelte'
</script>

{#if uiState.sideBarOpen && !DynamicGUI.current}
    <button
        onclick={() => {
            uiState.sideBarClosing = true
        }}
        class="risu-layer-composer absolute top-3 left-0 h-12 w-12 border-r border-b border-t border-darkborderc rounded-r-md bg-darkbg risu-interactive-border transition-colors flex items-center justify-center text-maintext"
    >
        <ArrowLeftIcon />
    </button>
{:else}
    <button
        onclick={() => {
            uiState.sideBarClosing = false
            uiState.sideBarOpen = true
        }}
        class="risu-layer-composer absolute top-3 left-0 h-12 w-12 border-r border-b border-t border-darkborderc rounded-r-md bg-darkbg risu-interactive-border transition-colors flex items-center justify-center text-maintext opacity-50 hover:opacity-90"
    >
        <ArrowRightIcon />
    </button>
{/if}
