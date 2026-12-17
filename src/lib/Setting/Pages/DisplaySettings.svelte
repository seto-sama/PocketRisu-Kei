<script lang="ts">
  import { language } from 'src/lang'
  import SettingPage from '../../UI/components/SettingPage.svelte'
  import SettingTabs from '../../UI/components/SettingTabs.svelte'
  import PresetHeader from '../../UI/components/PresetHeader.svelte'
  import SettingSections from '../SettingSections.svelte'
  import NotificationSoundSettings from './NotificationSoundSettings.svelte'
  import { settingsPages, settingTabs } from 'src/ts/setting/settingsMap'
  import { DBState, settingsMenu, overlayState } from 'src/ts/stores.svelte'
</script>

<SettingPage title={language.soundAndDisplay}>
  <PresetHeader
    label={language.currentThemePreset}
    activeName={DBState.db.themePresets?.[DBState.db.themePresetsId]?.name ?? 'Default'}
    onManage={() => (overlayState.themePresetListOpen = true)}
  />
  <SettingTabs tabs={settingTabs(settingsPages.display)} bind:selected={settingsMenu.display} />
  {#if settingsMenu.display === 3}
    <NotificationSoundSettings />
  {:else}
    <SettingSections tab={settingsPages.display.tabs[settingsMenu.display]} />
  {/if}
</SettingPage>
