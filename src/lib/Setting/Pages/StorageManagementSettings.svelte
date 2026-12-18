<script lang="ts">
  import SettingPage from '../../UI/components/SettingPage.svelte'
  import SettingTabs from '../../UI/components/SettingTabs.svelte'
  import SystemDashboard from './SystemDashboard.svelte'
  import SystemBackup from './SystemBackup.svelte'
  import PluginStorageViewer from './PluginStorageViewer.svelte'
  import { settingsPages, settingTabs } from 'src/ts/setting/settingsMap'
  import { settingsMenu } from 'src/ts/stores.svelte'
  import { language } from 'src/lang'
</script>

<SettingPage title={language.storageManagement}>
  <SettingTabs tabs={settingTabs(settingsPages.system)} bind:selected={settingsMenu.system} />

  {#if settingsMenu.system === 0}
    <SystemDashboard />
  {:else if settingsMenu.system === 1}
    <SystemBackup />
  {:else if settingsMenu.system === 2}
    <PluginStorageViewer />
  {/if}
</SettingPage>
