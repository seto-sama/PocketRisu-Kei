<script lang="ts">
  import { language } from 'src/lang'
  import IndexedPresetPicker from 'src/lib/UI/IndexedPresetPicker.svelte'
  import ApiKeyModeControl, {
    getInitialApiKeyInputMode,
    type ApiKeyInputMode,
  } from 'src/lib/Setting/ApiKeyModeControl.svelte'
  import PresetHeader from '../../UI/components/PresetHeader.svelte'
  import Slider from '../../UI/components/Slider.svelte'
  import Select from '../../UI/components/Select.svelte'
  import SelectOption from '../../UI/components/SelectOption.svelte'
  import { listApiKeys } from 'src/ts/preset/apiKeyPool'
  import SettingSections from '../SettingSections.svelte'
  import { settingsPages } from 'src/ts/setting/settingsMap'
  import { embeddingProvider } from 'src/ts/setting/hypaMemorySettingsData'
  import { DBState } from 'src/ts/stores.svelte'
  let { maxMemoryRatio }: { maxMemoryRatio: Promise<number> } = $props()
  let pickerOpen = $state(false)
  const initialOpenAIKeyRef = listApiKeys('openai').find(entry => entry.key === DBState.db.supaMemoryKey)?.id ?? ''
  const initialVoyageKeyRef = listApiKeys('voyage').find(entry => entry.key === DBState.db.voyageApiKey)?.id ?? ''
  const initialCustomKeyRef = listApiKeys().find(entry => entry.key === DBState.db.hypaCustomSettings.key)?.id ?? ''
  let openAIKeyRef = $state(initialOpenAIKeyRef)
  let voyageKeyRef = $state(initialVoyageKeyRef)
  let customKeyRef = $state(initialCustomKeyRef)
  let openAIKeyMode = $state<ApiKeyInputMode>(getInitialApiKeyInputMode(initialOpenAIKeyRef, DBState.db.supaMemoryKey))
  let voyageKeyMode = $state<ApiKeyInputMode>(getInitialApiKeyInputMode(initialVoyageKeyRef, DBState.db.voyageApiKey))
  let customKeyMode = $state<ApiKeyInputMode>(
    getInitialApiKeyInputMode(initialCustomKeyRef, DBState.db.hypaCustomSettings.key),
  )
  const preset = $derived(DBState.db.hypaV3Presets?.[DBState.db.hypaV3PresetId])
  const settings = $derived(preset?.settings)
  const openAIKeys = $derived(listApiKeys('openai'))
  const voyageKeys = $derived(listApiKeys('voyage'))
  const allKeys = $derived(listApiKeys())
  const provider = $derived(embeddingProvider(DBState.db.hypaModel))

  function selectEmbeddingProvider(name: string) {
    DBState.db.hypaModel = name === 'voyage' ? 'voyage4large' : name === 'custom' ? 'custom' : 'openai3small'
  }
  $effect(() => {
    for (const [ref, target] of [
      [openAIKeyRef, 'openai'],
      [voyageKeyRef, 'voyage'],
      [customKeyRef, 'custom'],
    ] as const) {
      if (!ref) continue
      const entry = allKeys.find(key => key.id === ref)
      if (!entry) {
        if (target === 'openai') {
          openAIKeyRef = ''
          openAIKeyMode = 'direct'
        } else if (target === 'voyage') {
          voyageKeyRef = ''
          voyageKeyMode = 'direct'
        } else {
          customKeyRef = ''
          customKeyMode = 'direct'
        }
        continue
      }
      if (target === 'openai') DBState.db.supaMemoryKey = entry.key
      else if (target === 'voyage') DBState.db.voyageApiKey = entry.key
      else DBState.db.hypaCustomSettings.key = entry.key
    }
  })

  function useKey(id: string, target: 'openai' | 'custom' | 'voyage') {
    if (target === 'openai') openAIKeyRef = id
    else if (target === 'voyage') voyageKeyRef = id
    else customKeyRef = id
    if (!id) return
    const key = allKeys.find(entry => entry.id === id)?.key
    if (!key) return
    if (target === 'openai') DBState.db.supaMemoryKey = key
    else if (target === 'voyage') DBState.db.voyageApiKey = key
    else DBState.db.hypaCustomSettings.key = key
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
    {:else if id === 'embedding.openaiKey'}
      <ApiKeyModeControl
        bind:mode={openAIKeyMode}
        entries={openAIKeys}
        selectedId={openAIKeyRef}
        bind:directValue={DBState.db.supaMemoryKey}
        onSelect={id => useKey(id, 'openai')}
      />
    {:else if id === 'embedding.voyageKey'}
      <ApiKeyModeControl
        bind:mode={voyageKeyMode}
        entries={voyageKeys}
        selectedId={voyageKeyRef}
        bind:directValue={DBState.db.voyageApiKey}
        onSelect={id => useKey(id, 'voyage')}
      />
    {:else if id === 'embedding.customKey'}
      <ApiKeyModeControl
        bind:mode={customKeyMode}
        entries={allKeys}
        selectedId={customKeyRef}
        bind:directValue={DBState.db.hypaCustomSettings.key}
        onSelect={id => useKey(id, 'custom')}
        showProvider
      />
    {/if}
  {/snippet}
</SettingSections>

<IndexedPresetPicker kind="hypaV3" bind:open={pickerOpen} />
