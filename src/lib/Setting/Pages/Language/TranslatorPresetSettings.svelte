<script lang="ts">
  import { language } from 'src/lang'
  import TranslatorPresetPicker from 'src/lib/UI/TranslatorPresetPicker.svelte'
  import PresetHeader from '../../../UI/components/PresetHeader.svelte'
  import { DBState } from 'src/ts/stores.svelte'
  let pickerOpen = $state(false)
  const activePreset = $derived(DBState.db.translatorPresets?.[DBState.db.translatorPresetId])
</script>

<PresetHeader
  compact
  label={language.presets}
  activeName={activePreset?.name ?? 'Default'}
  onManage={() => (pickerOpen = true)}
/>

<TranslatorPresetPicker bind:open={pickerOpen} />
