<script lang="ts">
  import MappedSettingsPage from '../MappedSettingsPage.svelte'
  import { settingsPages } from 'src/ts/setting/settingsMap'
</script>

<MappedSettingsPage page={settingsPages.accessibility} />
