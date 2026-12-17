<script lang="ts">
  import type { SettingsTab } from 'src/ts/setting/settingsMap'
  import { checkCondition } from 'src/ts/setting/utils'
  import { DBState } from 'src/ts/stores.svelte'
  import SettingLayout from './Wrappers/SettingLayout.svelte'
  import SettingRenderer from './SettingRenderer.svelte'
  let { tab }: { tab: SettingsTab } = $props()
  const sections = $derived(
    tab.sections?.filter(section => section.items.some(item => checkCondition(item, { db: DBState.db }))),
  )
</script>

{#each sections as section, index (section.items)}
  <SettingLayout variant="section" title={section.title?.()} first={index === 0} embedded={!section.title}>
    {#if section.warning}<span class="mb-2 text-xs text-danger">{section.warning()}</span>{/if}
    <SettingRenderer items={section.items} layout="row" />
  </SettingLayout>
{/each}
