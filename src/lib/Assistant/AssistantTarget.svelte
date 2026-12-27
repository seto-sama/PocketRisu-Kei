<script lang="ts">
  import { targetName } from 'src/ts/assistant/context'
  import type { Proposal } from 'src/ts/assistant/types'

  let { at }: Pick<Proposal, 'at'> = $props()

  const name = $derived(at && targetName(at))
</script>

{#if name}
  <p class="truncate border-b border-darkborderc px-2 py-1 text-xs text-subtext" title={name}>{name}</p>
{/if}
