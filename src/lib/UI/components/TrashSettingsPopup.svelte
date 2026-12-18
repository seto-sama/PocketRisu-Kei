<script lang="ts">
  import type { Snippet } from 'svelte'
  import { language } from 'src/lang'
  import { normalizeTrashRetentionDays } from 'src/ts/trashRetention'
  import type { SettingItem } from 'src/ts/setting/types'
  import SettingRenderer from '../../Setting/SettingRenderer.svelte'
  import MiniSettingsPopup from './MiniSettingsPopup.svelte'
  let { trigger }: { trigger: Snippet } = $props()
  const retentionSetting: SettingItem = {
    id: 'trashRetentionDays',
    type: 'number',
    labelKey: 'trashAutoDeleteSchedule',
    helpKey: 'trashAutoDeleteSchedule',
    getValue: db => normalizeTrashRetentionDays(db.trashRetentionDays),
    setValue: (db, value) => {
      db.trashRetentionDays = normalizeTrashRetentionDays(value)
    },
    options: { min: 0, suffix: () => language.trashRetentionDaysSuffix },
  }
</script>

<MiniSettingsPopup {trigger}>
  <SettingRenderer items={[retentionSetting]} />
</MiniSettingsPopup>
