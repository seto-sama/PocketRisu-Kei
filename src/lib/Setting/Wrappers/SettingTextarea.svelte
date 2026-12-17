<script lang="ts">
  import type { SettingProps } from 'src/ts/setting/types'
  import { commitSettingValue, getLabel, getSettingValue, resolveText } from 'src/ts/setting/utils'
  import Textarea from '../../UI/components/Textarea.svelte'
  import TokenCount from '../../UI/components/TokenCount.svelte'
  import SettingItemRow from './SettingItemRow.svelte'
  let { item, ctx }: SettingProps = $props()
  let localValue = $derived(getSettingValue(item, ctx) as string)
  let draftValue = $derived(localValue ?? '')
</script>

<SettingItemRow {item} {ctx} stacked>
  {#snippet control()}
    <Textarea
      bind:value={localValue}
      placeholder={resolveText(item.options?.placeholder)}
      popupTitle={getLabel(item)}
      commitMode="debounce"
      oncommit={value => commitSettingValue(item, value, ctx)}
      ondraft={value => (draftValue = value)}
    />
    {#if item.options?.showTokenCount}<TokenCount value={draftValue} className="mt-1" />{/if}
  {/snippet}
</SettingItemRow>
