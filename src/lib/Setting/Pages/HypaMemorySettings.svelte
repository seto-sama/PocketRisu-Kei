<script lang="ts">
  import { language } from 'src/lang'
  import IndexedPresetPicker from 'src/lib/UI/IndexedPresetPicker.svelte'
  import ApiKeyModeControl, { getInitialApiKeyInputMode } from 'src/lib/Setting/ApiKeyModeControl.svelte'
  import PresetHeader from '../../UI/components/PresetHeader.svelte'
  import Slider from '../../UI/components/Slider.svelte'
  import Select from '../../UI/components/Select.svelte'
  import SelectOption from '../../UI/components/SelectOption.svelte'
  import { listApiKeys } from 'src/ts/preset/apiKeyPool'
  import SettingSections from '../SettingSections.svelte'
  import { settingsPages } from 'src/ts/setting/settingsMap'
  import { embeddingProvider } from 'src/ts/process/memory/embeddingModels'
  import { DBState } from 'src/ts/stores.svelte'
  let { maxMemoryRatio }: { maxMemoryRatio: Promise<number> } = $props()
  let pickerOpen = $state(false)
  const preset = $derived(DBState.db.hypaV3Presets?.[DBState.db.hypaV3PresetId])
  const settings = $derived(preset?.settings)
  const provider = $derived(embeddingProvider(DBState.db.hypaModel))

  function selectEmbeddingProvider(name: string) {
    DBState.db.hypaModel = name === 'voyage' ? 'voyage4large' : name === 'custom' ? 'custom' : 'openai3small'
  }

  // A pooled key is copied into its setting and follows later edits of the pool.
  function keySlot(poolProvider: string | undefined, read: () => string, write: (key: string) => void) {
    const ref = listApiKeys(poolProvider).find(entry => entry.key === read())?.id ?? ''
    const slot = $state({ poolProvider, ref, mode: getInitialApiKeyInputMode(ref, read()) })
    $effect(() => {
      if (!slot.ref) return
      const entry = listApiKeys().find(entry => entry.id === slot.ref)
      if (entry) write(entry.key)
      else Object.assign(slot, { ref: '', mode: 'direct' })
    })
    return { slot, read, write }
  }
  const keySlots = {
    'embedding.openaiKey': keySlot(
      'openai',
      () => DBState.db.supaMemoryKey,
      key => (DBState.db.supaMemoryKey = key),
    ),
    'embedding.voyageKey': keySlot(
      'voyage',
      () => DBState.db.voyageApiKey,
      key => (DBState.db.voyageApiKey = key),
    ),
    'embedding.customKey': keySlot(
      undefined,
      () => DBState.db.hypaCustomSettings.key,
      key => (DBState.db.hypaCustomSettings.key = key),
    ),
  }
</script>

<SettingSections tab={settingsPages.otherBots.tabs[0]}>
  {#snippet control(id)}
    {#if id === 'hypa.preset'}
      <PresetHeader
        compact
        label={language.presets}
        activeName={preset?.name ?? 'Default'}
        onManage={() => (pickerOpen = true)}
      />
    {:else if id === 'hypa.maxMemoryRatio'}
      <div class="w-(--risu-control-width)">
        {#await maxMemoryRatio then ratio}<Slider
            min={0}
            max={1}
            step={0.01}
            fixed={2}
            disabled
            value={ratio}
          />{:catch}<span class="text-sm text-danger">
            {language.hypaV3Settings.maxMemoryTokensRatioError}
          </span>{/await}
      </div>
    {:else if id === 'hypa.extraSummarizationRatio'}
      <div class="w-(--risu-control-width)">
        <Slider
          min={0}
          max={1 - settings.memoryTokensRatio}
          step={0.01}
          fixed={2}
          bind:value={settings.extraSummarizationRatio}
        />
      </div>
    {:else if id === 'hypa.similarMemoryRatio'}
      <div class="w-(--risu-control-width)">
        <Slider
          min={0}
          max={1 - settings.recentMemoryRatio}
          step={0.01}
          fixed={2}
          bind:value={settings.similarMemoryRatio}
        />
      </div>
    {:else if id === 'hypa.randomMemoryRatio'}
      <div class="w-(--risu-control-width)">
        <Slider
          min={0}
          max={1}
          step={0.01}
          fixed={2}
          disabled
          value={Math.max(0, 1 - settings.recentMemoryRatio - settings.similarMemoryRatio)}
        />
      </div>
    {:else if id === 'embedding.provider'}
      <Select
        className="w-(--risu-control-width) text-sm"
        size="sm"
        value={provider}
        onchange={e => selectEmbeddingProvider(e.currentTarget.value)}
      >
        <SelectOption value="openai">OpenAI</SelectOption>
        <SelectOption value="voyage">Voyage</SelectOption>
        <SelectOption value="custom">Custom (OpenAI-Compatible)</SelectOption>
      </Select>
    {:else if id === 'embedding.model'}
      <Select className="w-(--risu-control-width) text-sm" size="sm" bind:value={DBState.db.hypaModel}>
        {#if provider === 'openai'}
          <SelectOption value="openai3small">text-embedding-3-small</SelectOption>
          <SelectOption value="openai3large">text-embedding-3-large</SelectOption>
          <SelectOption value="ada">Ada (text-embedding-ada-002)</SelectOption>
        {:else}
          <SelectOption value="voyage4large">voyage-4-large</SelectOption>
          <SelectOption value="voyageContext3">voyage-context-3</SelectOption>
          <SelectOption value="voyageContext4">voyage-context-4</SelectOption>
        {/if}
      </Select>
    {:else if id in keySlots}
      {const { slot, read, write } = $derived(keySlots[id])}
      <ApiKeyModeControl
        bind:mode={slot.mode}
        entries={listApiKeys(slot.poolProvider)}
        selectedId={slot.ref}
        bind:directValue={read, write}
        onSelect={ref => (slot.ref = ref)}
        showProvider={!slot.poolProvider}
      />
    {/if}
  {/snippet}
</SettingSections>

<IndexedPresetPicker kind="hypaV3" bind:open={pickerOpen} />
