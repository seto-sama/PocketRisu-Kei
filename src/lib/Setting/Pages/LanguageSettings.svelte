<script lang="ts">
  import { language } from 'src/lang'
  import SettingPage from '../../UI/components/SettingPage.svelte'
  import SettingTabs from '../../UI/components/SettingTabs.svelte'
  import SettingSections from '../SettingSections.svelte'
  import TranslationCachePanel from './Language/TranslationCachePanel.svelte'
  import { settingsPages, settingTabs } from 'src/ts/setting/settingsMap'
  import { settingsMenu } from 'src/ts/stores.svelte'
</script>

<SettingPage title={language.language}>
  <SettingTabs tabs={settingTabs(settingsPages.language)} bind:selected={settingsMenu.language} />
  {#if settingsMenu.language === 1}
    <TranslationCachePanel />
  {:else}
    <SettingSections tab={settingsPages.language.tabs[0]} />
  {/if}
</SettingPage>
