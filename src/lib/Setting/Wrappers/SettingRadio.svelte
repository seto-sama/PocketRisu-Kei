<script lang="ts">
  import type { SettingProps } from 'src/ts/setting/types'
  import { getLabel, getSettingValue, commitSettingValue } from 'src/ts/setting/utils'
  import ChoiceGroup from '../../UI/components/ChoiceGroup.svelte'
  import SettingItemRow from './SettingItemRow.svelte'
  let { item, ctx }: SettingProps = $props()
  let localValue = $derived(getSettingValue(item, ctx) as string)

  function commitValue(val: string) {
    localValue = val
    commitSettingValue(item, val, ctx)
  }
  let processedOptions = $derived(
    (item.options?.selectOptions ?? [])
      .filter(opt => !opt.condition || opt.condition(ctx))
      .map(opt => ({ value: opt.value, label: getLabel(opt) })),
  )
</script>

<SettingItemRow {item} {ctx} stacked>
  {#snippet control()}
    <ChoiceGroup bind:value={() => localValue, commitValue} options={processedOptions} />
  {/snippet}
</SettingItemRow>
