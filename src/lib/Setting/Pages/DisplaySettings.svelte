<script lang="ts">
  import { language } from 'src/lang'
  import PresetHeader from '../../UI/components/PresetHeader.svelte'
  import MappedSettingsPage from '../MappedSettingsPage.svelte'
  import { settingsPages } from 'src/ts/setting/settingsMap'
  import { DBState, overlayState } from 'src/ts/stores.svelte'
</script>

<MappedSettingsPage page={settingsPages.display}>
  {#snippet header()}
    <PresetHeader
      label={language.currentThemePreset}
      activeName={DBState.db.themePresets?.[DBState.db.themePresetsId]?.name ?? 'Default'}
      onManage={() => (overlayState.themePresetListOpen = true)}
    />
  {/snippet}
</MappedSettingsPage>
