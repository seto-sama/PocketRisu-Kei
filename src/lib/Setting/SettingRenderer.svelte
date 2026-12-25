<script lang="ts">
  import type { Component, Snippet } from 'svelte'
  import type { SettingItem, SettingMeta } from 'src/ts/setting/types'
  import { language } from 'src/lang'
  import { DBState } from 'src/ts/stores.svelte'
  import { settingRegistry } from 'src/ts/setting/settingRegistry'
  import { checkCondition, getLabel } from 'src/ts/setting/utils'
  import SettingRow from './Wrappers/SettingRow.svelte'

  interface Props {
    items: (SettingItem | SettingMeta)[]
    target?: object
    hideFirstDivider?: boolean
    compact?: boolean
    // Draws the controls of items without a type.
    control?: Snippet<[id: string]>
  }
  let { items, target, hideFirstDivider = true, compact, control: pageControl }: Props = $props()
  const ctx = $derived({ db: DBState.db, target })

  // Lazy because the search index imports components that import this one.
  const openLinkedSetting = async (id: string) => (await import('src/ts/setting/searchIndex')).openSettingItem(id)

  const isStacked = (item: SettingItem | SettingMeta) =>
    'type' in item && (item.type === 'textarea' || item.type === 'radio' || item.options?.stacked)
</script>

<div class={hideFirstDivider ? '[&>*:first-child]:border-t-0' : undefined}>
  {#each items as item (item.id)}
    {#if checkCondition(item, ctx)}
      <SettingRow
        title={getLabel(item)}
        description={item.helpKey && language.help[item.helpKey]}
        helpKey={item.helpKey}
        settingLink={item.helpLink && {
          label: getLabel(item.helpLink),
          open: () => void openLinkedSetting(item.helpLink!.settingId),
        }}
        settingId={item.id}
        stacked={isStacked(item)}
        {compact}
      >
        {#snippet control()}
          {#if !('type' in item)}
            {@render pageControl?.(item.id)}
          {:else if item.type === 'custom'}
            {const Control = $derived(item.component as unknown as Component<Record<string, unknown>>)}
            <Control {...item.componentProps} />
          {:else}
            {const Control = $derived(settingRegistry[item.type])}
            <Control {item} {ctx} />
          {/if}
        {/snippet}
      </SettingRow>
    {/if}
  {/each}
</div>
