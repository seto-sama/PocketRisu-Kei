<script lang="ts">
  import type { SettingProps } from 'src/ts/setting/types'
  import { getSettingValue, setSettingValue } from 'src/ts/setting/utils'
  import Switch from '../../UI/components/Switch.svelte'
  import SettingItemRow from './SettingItemRow.svelte'
  let { item, ctx }: SettingProps = $props()
</script>

<SettingItemRow {item} {ctx}>
  {#snippet control()}
    <Switch
      checked={!!getSettingValue(item, ctx)}
      reverse={item.options?.reverse}
      onCheckedChange={value => setSettingValue(item, value, ctx)}
    />
  {/snippet}
</SettingItemRow>
