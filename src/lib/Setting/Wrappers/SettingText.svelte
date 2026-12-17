<script lang="ts">
  import type { SettingProps } from 'src/ts/setting/types'
  import { getLabel, getSettingValue, commitSettingValue } from 'src/ts/setting/utils'
  import Input from '../../UI/components/Input.svelte'
  import Combobox from '../../UI/components/Combobox.svelte'
  import Help from 'src/lib/Others/Help.svelte'
  import SettingItemRow from './SettingItemRow.svelte'
  let { item, ctx }: SettingProps = $props()
  let localValue = $derived(getSettingValue(item, ctx) as string)
  let suggestions = $derived(item.options?.suggestions ?? [])

  function commitValue(val: string) {
    commitSettingValue(item, val, ctx)
  }
</script>

{#snippet field(row: boolean)}
  {#if suggestions.length > 0 && !item.options?.hideText}
    <Combobox
      containerClassName={row ? 'w-(--risu-control-width)' : undefined}
      className={row ? 'h-8 w-full text-sm' : 'mt-2'}
      marginBottom={!row}
      size={row ? 'sm' : undefined}
      options={suggestions}
      bind:value={localValue}
      placeholder={item.options?.placeholder}
      oncommit={() => commitValue(localValue)}
    />
  {:else}
    <Input
      className={row ? 'h-8 w-(--risu-control-width) text-sm' : 'mt-2'}
      marginBottom={!row}
      size={row ? 'sm' : undefined}
      bind:value={localValue}
      placeholder={item.options?.placeholder}
      hideText={item.options?.hideText}
      commitMode={item.options?.commitMode ?? 'blur'}
      debounceMs={item.options?.debounceMs}
      oncommit={commitValue}
    />
  {/if}
{/snippet}

{#if ctx.layout === 'row'}
  <SettingItemRow {item} compact={ctx.compact}>
    {#snippet control()}{@render field(true)}{/snippet}
  </SettingItemRow>
{:else}
  <span class="text-maintext {item.classes ?? ''}" data-setting-id={item.id}>
    {getLabel(item)}{#if item.helpKey}<Help key={item.helpKey} name={getLabel(item)} />{/if}
  </span>
  {@render field(false)}
{/if}
