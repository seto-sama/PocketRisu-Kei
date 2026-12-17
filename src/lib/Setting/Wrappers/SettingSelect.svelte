<script lang="ts">
  import type { SettingProps } from 'src/ts/setting/types'
  import { getLabel, getSettingValue, commitSettingValue } from 'src/ts/setting/utils'
  import { untrack } from 'svelte'
  import Select from '../../UI/components/Select.svelte'
  import SelectOption from '../../UI/components/SelectOption.svelte'
  import SettingItemRow from './SettingItemRow.svelte'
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

<SettingItemRow {item} {ctx}>
  {#snippet control()}
    <Select className="w-(--risu-control-width)" size="sm" bind:value={() => localValue, commitValue}>
      {#each processedOptions as option (option.value)}
        <SelectOption value={option.value}>{getLabel(option)}</SelectOption>
      {/each}
    </Select>
  {/snippet}
</SettingItemRow>
