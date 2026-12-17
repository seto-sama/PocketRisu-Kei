<script lang="ts">
  import { language } from 'src/lang'
  import { DBState } from 'src/ts/stores.svelte'
  import NotificationToggle from './Display/NotificationToggle.svelte'
  import SoundSetting from './Sound/SoundSetting.svelte'
  import SettingLayout from 'src/lib/Setting/Wrappers/SettingLayout.svelte'
  import SettingRenderer from '../SettingRenderer.svelte'
  import { soundVolumeItems } from 'src/ts/setting/displaySettingsData.svelte'
</script>

<SettingLayout variant="section" title={language.groupNotification} first>
  <div class="[&>*:first-child]:border-t-0">
    <NotificationToggle />
    <SoundSetting
      label={language.groupMessageNotification}
      description={language.help.descMessageSound}
      bind:sound={DBState.db.messageSound}
      volume={DBState.db.messageSoundVolume}
    />
    <SoundSetting
      label={language.groupTranslateNotification}
      description={language.help.descTranslateSound}
      bind:sound={DBState.db.translateSound}
      volume={DBState.db.translateSoundVolume}
    />
  </div>
</SettingLayout>

<SettingLayout variant="section" title={language.groupVolume}>
  <SettingRenderer items={soundVolumeItems} layout="row" />
</SettingLayout>
