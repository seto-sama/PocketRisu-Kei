<script lang="ts">
  import { ChevronDownIcon, ChevronUpIcon } from '@lucide/svelte'
  import { language } from 'src/lang'
  import IconButton from '../../UI/components/IconButton.svelte'
  import IconButtonGroup from '../../UI/components/IconButtonGroup.svelte'
  import Input from '../../UI/components/Input.svelte'
  import type { SearchSession } from './types'

  interface Props {
    searchState: SearchSession
    onSearch: (backward: boolean) => void
  }
  let { searchState, onSearch }: Props = $props()

  function resetResults() {
    searchState.results = []
    searchState.currentResultIndex = -1
  }
</script>

<div class="mb-2 flex items-center gap-2 sm:mb-4">
  <div class="relative flex flex-1 items-center">
    <form
      class="w-full"
      onsubmit={event => {
        event.preventDefault()
        onSearch(false)
      }}
    >
      <Input
        className="bg-darkbg! pr-20"
        placeholder={language.hypaV3Modal.searchPlaceholder}
        bind:value={searchState.query}
        oninput={resetResults}
        onkeydown={event => {
          if (event.key !== 'Enter' || !event.shiftKey) return
          event.preventDefault()
          onSearch(true)
        }}
      />
    </form>

    {#if searchState.results.length > 0}
      <span
        class="absolute right-2 top-1/2 -translate-y-1/2 rounded-md bg-selected/60 px-2 py-1 text-xs font-medium text-maintext"
      >
        {searchState.currentResultIndex + 1}/{searchState.results.length}
      </span>
    {/if}
  </div>

  <IconButtonGroup>
    <IconButton tabindex={-1} aria-label="Previous result" onclick={() => onSearch(true)} icon={ChevronUpIcon} />
    <IconButton tabindex={-1} aria-label="Next result" onclick={() => onSearch(false)} icon={ChevronDownIcon} />
  </IconButtonGroup>
</div>
