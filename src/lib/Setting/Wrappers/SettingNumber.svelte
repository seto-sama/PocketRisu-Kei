<script lang="ts">
  import type { SettingProps } from 'src/ts/setting/types'
  import {
    commitSettingValue,
    DISABLED_NUMBER,
    enabledNumber,
    getSettingValue,
    resolveText,
  } from 'src/ts/setting/utils'
  import NumberInput from '../../UI/components/NumberInput.svelte'
  import Switch from '../../UI/components/Switch.svelte'
  import SettingItemRow from './SettingItemRow.svelte'
  let { item, ctx }: SettingProps = $props()
  let localValue = $derived(getSettingValue(item, ctx) as number)
  const suffix = $derived(resolveText(item.options?.suffix))

  function commitValue(value: number | undefined) {
    if (value === undefined && item.options?.disableable) value = DISABLED_NUMBER
    if (value === undefined) return
    localValue = value
    commitSettingValue(item, value, ctx)
  }
</script>

<SettingItemRow {item} {ctx}>
  {#snippet control()}
    {#if item.options?.disableable && (typeof localValue !== 'number' || localValue === DISABLED_NUMBER)}
      <Switch checked={false} onCheckedChange={() => commitValue(enabledNumber(item))} />
    {:else}
      <div class="flex items-center gap-2">
        <NumberInput
          className={item.options?.inputClassName ?? 'w-24'}
          size="sm"
          padding
          min={item.options?.min}
          max={item.options?.max}
          allowEmpty={item.options?.disableable}
          placeholder={resolveText(item.options?.placeholder)}
          bind:value={localValue}
          commitMode="blur"
          onCommit={commitValue}
        />
        {#if suffix}<span class="text-subtext text-xs shrink-0">{suffix}</span>{/if}
      </div>
    {/if}
  {/snippet}
</SettingItemRow>
