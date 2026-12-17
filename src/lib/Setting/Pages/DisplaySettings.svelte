<script lang="ts">
  import { language } from 'src/lang'
  import SettingPage from '../../UI/components/SettingPage.svelte'
  import SettingTabs from '../../UI/components/SettingTabs.svelte'
  import PresetHeader from '../../UI/components/PresetHeader.svelte'
  import SettingSections from '../SettingSections.svelte'
  import NotificationToggle from './Display/NotificationToggle.svelte'
  import SoundSetting from './Sound/SoundSetting.svelte'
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
  <SettingSections tab={settingsPages.display.tabs[settingsMenu.display]}>
    {#snippet control(id)}
      {#if id === 'sound.notification'}
        <NotificationToggle />
      {:else if id === 'sound.message'}
        <SoundSetting bind:sound={DBState.db.messageSound} volume={DBState.db.messageSoundVolume} />
      {:else}
        <SoundSetting bind:sound={DBState.db.translateSound} volume={DBState.db.translateSoundVolume} />
      {/if}
    {/snippet}
  </SettingSections>
</SettingPage>
