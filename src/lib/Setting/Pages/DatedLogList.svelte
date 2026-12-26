<script lang="ts" generics="T extends { timestamp: number }">
  import type { Snippet } from 'svelte'
  import { formatDate, getClock } from 'src/ts/util/dateTime'
  import SettingLayout from '../Wrappers/SettingLayout.svelte'

  const {
    entries,
    key,
    row,
    className = '',
  }: {
    entries: T[]
    key: keyof T
    row: Snippet<[T, string]>
    className?: string
  } = $props()
  const days = $derived(entries.map(entry => formatDate(new Date(entry.timestamp))))
</script>

<div class="@container">
  <SettingLayout variant="list" {className}>
    {#each entries as entry, i (entry[key])}
      {#if days[i] !== days[i - 1]}
        <h3 class="col-span-full bg-lightbg/50 px-3 py-1.5 text-xs font-medium text-subtext tabular-nums">{days[i]}</h3>
      {/if}
      {@render row(entry, getClock().format(entry.timestamp))}
    {/each}
  </SettingLayout>
</div>
