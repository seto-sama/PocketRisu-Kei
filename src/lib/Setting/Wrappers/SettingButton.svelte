<script lang="ts">
  import type { SettingProps } from 'src/ts/setting/types'
  import { getLabel, getSettingValue } from 'src/ts/setting/utils'
  import Button from '../../UI/components/Button.svelte'
  import Help from 'src/lib/Others/Help.svelte'
  let { item, ctx }: SettingProps = $props()
  let withSectionLabel = $derived(item.getValue !== undefined)
  let buttonText = $derived(withSectionLabel ? String(getSettingValue(item, ctx) ?? '') : getLabel(item))
</script>

{#if withSectionLabel}
  <span class="text-maintext {item.classes ?? 'mt-4'}">
    {getLabel(item)}{#if item.helpKey}<Help key={item.helpKey} name={getLabel(item)} />{/if}
  </span>
  <Button className="mt-2" onclick={item.options?.onClick}>
    {buttonText}
  </Button>
{:else}
  <Button className={item.classes ?? 'mt-4'} onclick={item.options?.onClick}>
    {buttonText}
  </Button>
{/if}
