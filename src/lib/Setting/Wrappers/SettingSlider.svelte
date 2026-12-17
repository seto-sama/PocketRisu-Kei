<script lang="ts">
  import type { SettingProps } from 'src/ts/setting/types'
  import { commitSettingValue, DISABLED_NUMBER, enabledNumber, getSettingValue } from 'src/ts/setting/utils'
  import Slider from '../../UI/components/Slider.svelte'
  import Switch from '../../UI/components/Switch.svelte'
  import SettingItemRow from './SettingItemRow.svelte'
  let { item, ctx }: SettingProps = $props()
  let localValue = $derived(getSettingValue(item, ctx) as number)
  const options = $derived(item.options ?? {})

  // Convert raw stored units at the binding boundary (e.g. temperature 0–200 ↔ 0–2).
  const multiplier = $derived(options.multiple ?? 1)
  const min = $derived(round((options.min ?? 0) * multiplier))
  const step = $derived(round((options.step ?? 1) * multiplier))

  function round(value: number): number {
    return Math.round(value * 1e6) / 1e6
  }

  function commitValue(value: number) {
    localValue = value
    commitSettingValue(item, value, ctx)
  }
</script>

<SettingItemRow {item} {ctx}>
  {#snippet control()}
    {#if options.disableable && (typeof localValue !== 'number' || localValue === DISABLED_NUMBER)}
      <Switch checked={false} onCheckedChange={() => commitValue(enabledNumber(item))} />
    {:else}
      <div class="w-(--risu-control-width)">
        <!-- One step below the minimum turns a disableable slider off. -->
        <Slider
          min={options.disableable ? round(min - step) : min}
          max={round((options.max ?? 100) * multiplier)}
          {step}
          fixed={options.fixed}
          format={options.customText}
          inputWidth="w-16"
          bind:value={
            () => (typeof localValue === 'number' ? round(localValue * multiplier) : min),
            value => commitValue(options.disableable && value < min ? DISABLED_NUMBER : round(value / multiplier))
          }
        />
      </div>
    {/if}
  {/snippet}
</SettingItemRow>
