<script lang="ts">
  import type { SettingProps } from 'src/ts/setting/types'
  import { getSettingValue, setSettingValue } from 'src/ts/setting/utils'
  import Switch from '../../UI/components/Switch.svelte'
  let { item, ctx }: SettingProps = $props()
</script>

<Switch
  checked={!!getSettingValue(item, ctx)}
  reverse={item.options?.reverse}
  onCheckedChange={value => setSettingValue(item, value, ctx)}
/>
