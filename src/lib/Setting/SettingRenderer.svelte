<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { SettingItem, SettingContext, SettingMeta } from 'src/ts/setting/types'
  import { DBState } from 'src/ts/stores.svelte'
  import { settingRegistry } from 'src/ts/setting/settingRegistry'
  import { checkCondition } from 'src/ts/setting/utils'
  import SettingItemRow from './Wrappers/SettingItemRow.svelte'

  interface Props {
    items: (SettingItem | SettingMeta)[]
    target?: object
    hideFirstDivider?: boolean
    compact?: boolean
    // Draws the controls of items without a type.
    control?: Snippet<[id: string]>
  }
  let { items, target, hideFirstDivider = true, compact = false, control: pageControl }: Props = $props()
  let ctx: SettingContext = $derived({ db: DBState.db, target, compact })
</script>

<div class={hideFirstDivider ? '[&>*:first-child]:border-t-0' : undefined}>
  {#each items as item (item.id)}
    {#if checkCondition(item, ctx)}
      {#if 'type' in item}
        {const Component = $derived(settingRegistry[item.type])}
        <Component {item} {ctx} />
      {:else}
        <SettingItemRow {item} {ctx}>
          {#snippet control()}{@render pageControl?.(item.id)}{/snippet}
        </SettingItemRow>
      {/if}
    {/if}
  {/each}
</div>
