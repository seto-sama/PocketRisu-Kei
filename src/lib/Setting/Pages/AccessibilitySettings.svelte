<script lang="ts">
  import { language } from 'src/lang'
  import SettingPage from '../../UI/components/SettingPage.svelte'
  import SettingTabs from '../../UI/components/SettingTabs.svelte'
  import SettingSections from '../SettingSections.svelte'
  import { settingsPages, settingTabs } from 'src/ts/setting/settingsMap'
  import { settingsMenu } from 'src/ts/stores.svelte'
</script>

<SettingPage title={language.accessibility}>
  <SettingTabs tabs={settingTabs(settingsPages.accessibility)} bind:selected={settingsMenu.accessibility} />
  <SettingSections tab={settingsPages.accessibility.tabs[settingsMenu.accessibility]} />
</SettingPage>
