<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { SettingsTab } from 'src/ts/setting/settingsMap'
  import { checkCondition } from 'src/ts/setting/utils'
  import { DBState } from 'src/ts/stores.svelte'
  import SettingLayout from './Wrappers/SettingLayout.svelte'
  import SettingRenderer from './SettingRenderer.svelte'
  let { tab, compact, control }: { tab: SettingsTab; compact?: boolean; control?: Snippet<[id: string]> } = $props()
  const sections = $derived(
    (tab.sections ?? [])
      .map(section => ({ ...section, target: section.target?.(DBState.db) }))
      .filter(({ items, target }) => items.some(item => checkCondition(item, { db: DBState.db, target }))),
  )
</script>

{#each sections as { title, warning, items, target }, index (items)}
  <SettingLayout variant="section" title={title?.()} first={index === 0} embedded={!title}>
    {#if warning}<span class="mb-2 text-xs text-danger">{warning()}</span>{/if}
    <SettingRenderer {items} {target} {compact} {control} />
  </SettingLayout>
{/each}
