<script lang="ts">
  import type { SettingProps } from 'src/ts/setting/types'
  import { getLabel, getSettingValue, commitSettingValue } from 'src/ts/setting/utils'
  import Textarea from '../../UI/components/Textarea.svelte'
  import TokenCount from '../../UI/components/TokenCount.svelte'
  import Help from 'src/lib/Others/Help.svelte'
  import { language } from 'src/lang'
  let { item, ctx }: SettingProps = $props()
  let localValue = $derived(getSettingValue(item, ctx) as string)
  let draftValue = $derived(localValue ?? '')

  function commitValue(val: string) {
    commitSettingValue(item, val, ctx)
  }
</script>

{#snippet editor(row: boolean)}
  <Textarea
    className={row ? 'mt-2' : 'mt-2 mb-4'}
    bind:value={localValue}
    placeholder={item.options?.placeholder}
    popupTitle={getLabel(item)}
    commitMode={item.options?.commitMode ?? 'debounce'}
    debounceMs={item.options?.debounceMs}
    oncommit={commitValue}
    ondraft={value => (draftValue = value)}
  />
  {#if item.options?.showTokenCount}
    <TokenCount value={draftValue} className={row ? 'mt-1' : 'mb-4'} />
  {/if}
{/snippet}

{#if ctx.layout === 'row'}
  <div class="py-3 border-t border-darkborderc" data-setting-id={item.id}>
    <span class="text-sm text-maintext">{getLabel(item)}</span>
    {#if item.helpKey && language.help[item.helpKey]}
      <p class="text-xs text-subtext mt-0.5">{language.help[item.helpKey]}</p>
    {/if}
    {@render editor(true)}
  </div>
{:else}
  <span class="text-maintext {item.classes ?? ''}" data-setting-id={item.id}>
    {getLabel(item)}{#if item.helpKey}<Help key={item.helpKey} name={getLabel(item)} />{/if}
  </span>
  {@render editor(false)}
{/if}
