<script lang="ts">
  import type { SettingProps } from 'src/ts/setting/types'
  import { getLabel, getSettingValue, commitSettingValue } from 'src/ts/setting/utils'
  import { untrack } from 'svelte'
  import Select from '../../UI/components/Select.svelte'
  import SelectOption from '../../UI/components/SelectOption.svelte'
  import Help from 'src/lib/Others/Help.svelte'
  import SettingItemRow from './SettingItemRow.svelte'
  import { language } from 'src/lang'
  let { item, ctx }: SettingProps = $props()
  let localValue = $derived(getSettingValue(item, ctx) as string)

  function commitValue(val: string) {
    localValue = val
    commitSettingValue(item, val, ctx)
  }
  let processedOptions = $derived(
    (item.options?.selectOptions ?? []).filter(opt => !opt.condition || opt.condition(ctx)),
  )

  // Use the first visible option if conditions hide the current selection.
  $effect(() => {
    const currentValue = untrack(() => localValue)
    if (
      processedOptions.length > 0 &&
      currentValue !== undefined &&
      !processedOptions.some(o => o.value === currentValue)
    ) {
      commitValue(processedOptions[0].value)
    }
  })
</script>

{#snippet field(row: boolean)}
  <Select
    className={row ? 'w-(--risu-control-width)' : 'mt-2 mb-4'}
    size={row ? 'sm' : undefined}
    bind:value={() => localValue, commitValue}
  >
    {#each processedOptions as opt}
      <SelectOption value={opt.value}>
        {opt.labelKey ? language[opt.labelKey] : opt.label}
      </SelectOption>
    {/each}
  </Select>
{/snippet}

{#if ctx.layout === 'row'}
  <SettingItemRow {item} compact={ctx.compact}>
    {#snippet control()}{@render field(true)}{/snippet}
  </SettingItemRow>
{:else}
  <span class="text-maintext {item.classes ?? 'mt-4'}" data-setting-id={item.id}>
    {getLabel(item)}{#if item.helpKey}<Help key={item.helpKey} name={getLabel(item)} />{/if}
  </span>
  {@render field(false)}
{/if}
