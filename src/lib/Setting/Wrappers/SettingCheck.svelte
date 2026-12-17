<script lang="ts">
  import type { SettingProps } from 'src/ts/setting/types'
  import { getSettingValue, setSettingValue, isSettingDisabled } from 'src/ts/setting/utils'
  import Switch from '../../UI/components/Switch.svelte'
  import SettingItemRow from './SettingItemRow.svelte'
  let { item, ctx }: SettingProps = $props()
  let disabled = $derived(isSettingDisabled(item, ctx))
</script>

<SettingItemRow {item} compact={ctx.compact}>
  {#snippet control()}
    <Switch
      checked={!!getSettingValue(item, ctx)}
      reverse={item.options?.reverse}
      {disabled}
      onCheckedChange={value => setSettingValue(item, value, ctx)}
    />
  {/snippet}
</SettingItemRow>
