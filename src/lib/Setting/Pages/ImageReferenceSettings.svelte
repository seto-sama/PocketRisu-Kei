<script lang="ts">
  import { language } from 'src/lang'
  import SettingRenderer from '../SettingRenderer.svelte'
  import { imageReferenceItems } from 'src/ts/setting/imageSettingsData'
  import NovelAIReferenceList from 'src/lib/Setting/Pages/NovelAIReferenceList.svelte'
  import ImageReferencePresetList from 'src/lib/UI/ImageReferencePresetList.svelte'
  import PresetHeader from '../../UI/components/PresetHeader.svelte'
  import { getCurrentImageGenerationPreset } from 'src/ts/imageGeneration/presets'
  import { supportsNAIReferenceMode } from 'src/ts/imageGeneration/novelaiReference'
  import { DBState } from 'src/ts/stores.svelte'
  let pickerOpen = $state(false)
  let selectedId = $state('')
  const presets = $derived(DBState.db.imageReferencePresets ?? [])
  const preset = $derived(presets.find(item => item.id === selectedId) ?? presets[0])
  const model = $derived(getCurrentImageGenerationPreset(DBState.db).settings.NAIImgModel)
</script>

<SettingRenderer items={imageReferenceItems} target={preset}>
  {#snippet control()}
    <PresetHeader
      compact
      label={language.imageReferencePreset}
      activeName={preset?.name ?? language.none}
      onManage={() => (pickerOpen = true)}
    />
  {/snippet}
</SettingRenderer>
{#if preset}
  {#if !supportsNAIReferenceMode(preset.mode, model)}
    <p class="pb-3 text-xs text-danger">{language.imageSettings.referenceUnsupportedModel}</p>
  {/if}
  <div class="pb-3">
    {#key `${preset.id}:${preset.mode}`}
      <NovelAIReferenceList
        kind={preset.mode === 'vibe' ? 'vibe' : 'precise'}
        generationModel={model}
        bind:preciseReferences={preset.preciseReferences}
        bind:vibeReferences={preset.vibeReferences}
      />
    {/key}
  </div>
{/if}

<ImageReferencePresetList
  mode="manage"
  bind:open={pickerOpen}
  selectedId={preset?.id}
  onSelect={id => (selectedId = id)}
/>
