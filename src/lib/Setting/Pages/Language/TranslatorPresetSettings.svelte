<script lang="ts">
  import { language } from 'src/lang'
  import IndexedPresetPicker from 'src/lib/UI/IndexedPresetPicker.svelte'
  import PresetHeader from '../../../UI/components/PresetHeader.svelte'
  import { DBState } from 'src/ts/stores.svelte'
  import { getCurrentTranslatorPresetFromState } from 'src/ts/translator/presets'
  let pickerOpen = $state(false)
  const activePreset = $derived(getCurrentTranslatorPresetFromState(DBState.db))
</script>

<PresetHeader compact label={language.presets} activeName={activePreset.name} onManage={() => (pickerOpen = true)} />

<IndexedPresetPicker kind="translator" bind:open={pickerOpen} />
