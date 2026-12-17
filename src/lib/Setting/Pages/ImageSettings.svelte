<script lang="ts">
  import { language } from 'src/lang'
  import ApiKeyModeControl, {
    getInitialApiKeyInputMode,
    type ApiKeyInputMode,
  } from 'src/lib/Setting/ApiKeyModeControl.svelte'
  import Button from '../../UI/components/Button.svelte'
  import Select from '../../UI/components/Select.svelte'
  import SelectOption from '../../UI/components/SelectOption.svelte'
  import { DBState } from 'src/ts/stores.svelte'
  import { listApiKeys } from 'src/ts/preset/apiKeyPool'
  import { selectSingleFile } from 'src/ts/util'
  import { notifyError } from 'src/ts/alert.svelte'
  import PresetHeader from '../../UI/components/PresetHeader.svelte'
  import { untrack } from 'svelte'
  import NovelAIImageControl from 'src/lib/UI/NovelAIImageControl.svelte'
  import SettingSections from '../SettingSections.svelte'
  import { settingsPages } from 'src/ts/setting/settingsMap'
  import ImageStylePresetList from 'src/lib/UI/ImageStylePresetList.svelte'
  import ImageGenerationPresetPicker from 'src/lib/UI/ImageGenerationPresetPicker.svelte'
  import { getNAIImageBaseModel } from 'src/ts/imageGeneration/novelaiEffort'
  const imagePreset = $derived(DBState.db.imageGenerationPresets[DBState.db.imageGenerationPresetId])
  const settings = $derived(imagePreset.settings)
  const imageNovelAIKeys = $derived.by(() => {
    void DBState.db.apiKeyPool
    return listApiKeys('novelai')
  })
  const imageNovelAIKeyRef = $derived(validImageKeyRef(imageNovelAIKeys))
  let imageNovelAIKeyMode = $state<ApiKeyInputMode>('direct')
  let presetPickerOpen = $state(false)

  function validImageKeyRef(keys: { id: string }[]): string {
    const ref = settings.imageApiKeyRefs?.novelai ?? ''
    return keys.some(key => key.id === ref) ? ref : ''
  }

  function selectImageKey(value: string) {
    settings.imageApiKeyRefs = {
      ...(settings.imageApiKeyRefs ?? {}),
      novelai: value || undefined,
    }
  }
  $effect(() => {
    if (settings.imageApiKeyRefs?.novelai && !imageNovelAIKeyRef) {
      selectImageKey('')
      imageNovelAIKeyMode = 'direct'
    }
  })

  // Re-init only on preset switch; tracking the key ref would undo the mode toggle.
  $effect(() => {
    void imagePreset.id
    untrack(() => {
      imageNovelAIKeyMode = getInitialApiKeyInputMode(imageNovelAIKeyRef, settings.NAIApiKey)
    })
  })

  async function importComfyWorkflow() {
    const config = settings.comfyConfig
    try {
      const file = await selectSingleFile(['json'])
      if (!file) return
      const workflow = new TextDecoder().decode(file.data)
      JSON.parse(workflow)
      config.workflow = workflow
    } catch (error) {
      notifyError(error instanceof SyntaxError ? language.imageSettings.invalidWorkflowJson : error)
    }
  }
</script>

<SettingSections tab={settingsPages.otherBots.tabs[2]}>
  {#snippet control(id)}
    {#if id === 'image.preset'}
      <PresetHeader
        compact
        label={language.imageGenerationPreset}
        activeName={imagePreset.name}
        onManage={() => (presetPickerOpen = true)}
      />
    {:else if id === 'image.stylePreset'}
      <ImageStylePresetList compact />
    {:else if id === 'image.novelaiKey'}
      <ApiKeyModeControl
        bind:mode={imageNovelAIKeyMode}
        entries={imageNovelAIKeys}
        selectedId={imageNovelAIKeyRef}
        bind:directValue={settings.NAIApiKey}
        onSelect={selectImageKey}
        placeholder="pst-..."
      />
    {:else if id === 'image.novelaiModel'}
      <Select
        className="w-(--risu-control-width) text-sm"
        size="sm"
        value={getNAIImageBaseModel(settings.NAIImgModel)}
        onchange={event => (settings.NAIImgModel = event.currentTarget.value)}
      >
        <SelectOption value="nai-diffusion-5-full">NAI V5 Full</SelectOption>
        <SelectOption value="nai-diffusion-5-curated">NAI V5 Curated</SelectOption>
        <SelectOption value="nai-diffusion-4-5-full">NAI V4.5 Full</SelectOption>
        <SelectOption value="nai-diffusion-4-5-curated">NAI V4.5 Curated</SelectOption>
        <SelectOption value="nai-diffusion-4-full">NAI V4 Full</SelectOption>
        <SelectOption value="nai-diffusion-4-curated-preview">NAI V4 Curated</SelectOption>
      </Select>
    {:else if id === 'image.importWorkflow'}
      <Button variant="outline" size="sm" onclick={importComfyWorkflow} data-file-picker>
        {language.select}
      </Button>
    {:else}
      <NovelAIImageControl {id} {settings} />
    {/if}
  {/snippet}
</SettingSections>

<ImageGenerationPresetPicker bind:open={presetPickerOpen} />
