<script lang="ts">
    import { overlayState } from 'src/ts/stores.svelte'
    import { language } from 'src/lang'
    import Dialog from '../UI/components/Dialog.svelte'
</script>

<Dialog
    open={overlayState.loadingOverlay.active}
    closable={false}
    dismissible={false}
    size="sm"
    ariaLabel={overlayState.loadingOverlay.text || 'Loading...'}
    contentClass="items-center border-0 bg-transparent shadow-none"
    bodyClass="flex flex-col items-center gap-3"
>
    <svg
        class="animate-spin h-8 w-8 text-themewhite"
        style="will-change: transform;"
        xmlns="http://www.w3.org/2000/svg"
        fill="none"
        viewBox="0 0 24 24"
    >
        <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
        <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"></path>
    </svg>
    <span class="text-sm text-themewhite">{overlayState.loadingOverlay.text || 'Loading...'}</span>
    {#if overlayState.loadingOverlay.onCancel}
        <button
            class="mt-1 px-4 py-1.5 text-sm text-themewhite/50 hover:text-themewhite border border-themewhite/50 rounded-md transition-colors cursor-pointer"
            onclick={() => {
                overlayState.loadingOverlay.onCancel?.()
            }}
        >
            {language.cancel}
        </button>
    {/if}
</Dialog>
