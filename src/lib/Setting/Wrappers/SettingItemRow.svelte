<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { SettingContext, SettingMeta } from 'src/ts/setting/types'
  import { getLabel } from 'src/ts/setting/utils'
  import { language } from 'src/lang'
  import SettingRow from './SettingRow.svelte'
  let { item, ctx, stacked, control }: { item: SettingMeta; ctx: SettingContext; stacked?: boolean; control: Snippet } =
    $props()
</script>

<SettingRow
  title={getLabel(item)}
  description={item.helpKey ? language.help[item.helpKey] : item.description?.(ctx)}
  helpKey={item.helpKey}
  compact={ctx.compact}
  settingId={item.id}
  {stacked}
  {control}
/>
