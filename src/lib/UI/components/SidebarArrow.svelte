<script lang="ts">
  import { ArrowLeftIcon, ArrowRightIcon, ChevronRightIcon } from '@lucide/svelte'
  import { language } from 'src/lang'
  import { toggleSidebar } from 'src/ts/hotkey'
  import { DynamicGUI, uiState } from 'src/ts/stores.svelte'
</script>

{#if DynamicGUI.current}
  <!-- Wider than the visible handle so it stays easy to tap, and as tall as the AudioPlayer beside it. -->
  <button
    onclick={toggleSidebar}
    aria-label={language.hotkeyDesc.toggleSidebar}
    class="group risu-layer-composer absolute top-3 left-0 h-19 w-6 text-maintext"
  >
    <span
      class="flex h-full w-3 items-center justify-center rounded-r-md border-y border-r border-darkborderc bg-darkbg opacity-70 transition-opacity group-hover:opacity-100"
    >
      <ChevronRightIcon class="size-3 shrink-0" />
    </span>
  </button>
{:else}
  <button
    onclick={toggleSidebar}
    aria-label={language.hotkeyDesc.toggleSidebar}
    class="risu-layer-composer absolute top-3 left-0 h-12 w-12 border-r border-b border-t border-darkborderc rounded-r-md bg-darkbg risu-interactive-border transition-colors flex items-center justify-center text-maintext"
    class:opacity-50={!uiState.sideBarOpen}
    class:hover:opacity-90={!uiState.sideBarOpen}
  >
    {#if uiState.sideBarOpen}
      <ArrowLeftIcon />
    {:else}
      <ArrowRightIcon />
    {/if}
  </button>
{/if}
