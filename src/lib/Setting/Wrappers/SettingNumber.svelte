<script lang="ts">
  import type { SettingProps } from 'src/ts/setting/types'
  import { getLabel, getSettingValue, commitSettingValue, isSettingDisabled } from 'src/ts/setting/utils'
  import NumberInput from '../../UI/components/NumberInput.svelte'
  import Switch from '../../UI/components/Switch.svelte'
  import Help from 'src/lib/Others/Help.svelte'
  import SettingItemRow from './SettingItemRow.svelte'
  let { item, ctx }: SettingProps = $props()
  let localValue = $derived(getSettingValue(item, ctx) as number)
  let disabled = $derived(isSettingDisabled(item, ctx))
  let numberEnabled = $derived(typeof localValue === 'number' && localValue !== -1000)

  function commitValue(val: number | undefined) {
    const nextValue = val === undefined && item.options?.disableable ? -1000 : val
    if (nextValue === undefined) return
    localValue = nextValue
    commitSettingValue(item, nextValue, ctx)
    void item.options?.onCommit?.(nextValue, ctx)
  }

  function setNumberEnabled(on: boolean) {
    const defaultValue = item.options?.defaultValue
    const enabledValue =
      typeof defaultValue === 'number' && Number.isFinite(defaultValue) ? defaultValue : (item.options?.min ?? 0)
    commitValue(on ? enabledValue : undefined)
  }
</script>

{#if ctx.layout === 'row' || ctx.layout === 'block'}
  <!-- Number fields reuse the row layout because they need no full-width editor. -->
  <SettingItemRow {item} compact={ctx.compact}>
    {#snippet control()}
      {#if !item.options?.disableable || numberEnabled}
        <div class="flex items-center gap-2">
          <NumberInput
            className={item.options?.inputClassName ?? 'w-24'}
            size="sm"
            padding={true}
            min={item.options?.min}
            max={item.options?.max}
            allowEmpty={item.options?.disableable}
            placeholder={item.options?.placeholder}
            {disabled}
            bind:value={localValue}
            commitMode={item.options?.commitMode ?? 'blur'}
            debounceMs={item.options?.debounceMs}
            onCommit={commitValue}
          />
          {#if item.options?.suffix}<span class="text-subtext text-xs shrink-0">
              {typeof item.options.suffix === 'function' ? item.options.suffix() : item.options.suffix}
            </span>{/if}
        </div>
      {:else}
        <Switch checked={false} onCheckedChange={setNumberEnabled} />
      {/if}
    {/snippet}
  </SettingItemRow>
{:else}
  <span class="text-maintext {item.classes ?? ''}" data-setting-id={item.id}>
    {getLabel(item)}{#if item.helpKey}<Help key={item.helpKey} name={getLabel(item)} />{/if}
  </span>
  <NumberInput
    className="mt-2"
    marginBottom={true}
    min={item.options?.min}
    max={item.options?.max}
    allowEmpty={item.options?.disableable}
    placeholder={item.options?.placeholder}
    {disabled}
    bind:value={localValue}
    commitMode={item.options?.commitMode ?? 'blur'}
    debounceMs={item.options?.debounceMs}
    onCommit={commitValue}
  />
{/if}
