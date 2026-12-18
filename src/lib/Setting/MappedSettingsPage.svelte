<script lang="ts">
  import type { Snippet } from 'svelte'
  import SettingPage from '../UI/components/SettingPage.svelte'
  import SettingTabs from '../UI/components/SettingTabs.svelte'
  import SettingSections from './SettingSections.svelte'
  import { settingTabs, type SettingsPage, type SettingsTab } from 'src/ts/setting/settingsMap'
  import { settingsMenu, type SettingsSubmenuKey } from 'src/ts/stores.svelte'
  let {
    page,
    header,
  }: { page: SettingsPage & { menuKey: SettingsSubmenuKey; tabs: SettingsTab[] }; header?: Snippet } = $props()
</script>

<SettingPage title={page.label()}>
  {@render header?.()}
  <SettingTabs tabs={settingTabs(page)} bind:selected={settingsMenu[page.menuKey]} />
  <SettingSections tab={page.tabs[settingsMenu[page.menuKey]]} />
</SettingPage>
