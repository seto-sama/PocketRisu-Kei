<script lang="ts">
  import type { SettingProps } from 'src/ts/setting/types'
  import { commitSettingValue, getSettingValue, resolveText } from 'src/ts/setting/utils'
  import Input from '../../UI/components/Input.svelte'
  import Combobox from '../../UI/components/Combobox.svelte'
  import SettingItemRow from './SettingItemRow.svelte'
  let { item, ctx }: SettingProps = $props()
  let localValue = $derived(getSettingValue(item, ctx) as string)
  const placeholder = $derived(resolveText(item.options?.placeholder))
</script>

<SettingItemRow {item} {ctx}>
  {#snippet control()}
    {#if item.options?.suggestions?.length}
      <Combobox
        containerClassName="w-(--risu-control-width)"
        className="h-8 w-full text-sm"
        size="sm"
        options={item.options.suggestions}
        bind:value={localValue}
        {placeholder}
        oncommit={() => commitSettingValue(item, localValue, ctx)}
      />
    {:else}
      <Input
        className="h-8 w-(--risu-control-width) text-sm"
        size="sm"
        bind:value={localValue}
        {placeholder}
        commitMode="blur"
        oncommit={value => commitSettingValue(item, value, ctx)}
      />
    {/if}
  {/snippet}
</SettingItemRow>
