<script lang="ts">
  import { language } from 'src/lang'
  import PresetPickerActions from 'src/lib/UI/PresetPickerActions.svelte'
  import PresetPickerLayout from 'src/lib/UI/PresetPickerLayout.svelte'
  import ApiKeyModeControl, {
    getInitialApiKeyInputMode,
    type ApiKeyInputMode,
  } from 'src/lib/Setting/ApiKeyModeControl.svelte'
  import PresetHeader from '../../UI/components/PresetHeader.svelte'
  import Slider from '../../UI/components/Slider.svelte'
  import Select from '../../UI/components/Select.svelte'
  import SelectOption from '../../UI/components/SelectOption.svelte'
  import InlineEditableName from '../../UI/components/InlineEditableName.svelte'
  import { alertConfirm, notifyError, notifySuccess } from 'src/ts/alert.svelte'
  import { exportPreset, importPresets } from 'src/ts/preset/transfer'
  import { listApiKeys } from 'src/ts/preset/apiKeyPool'
  import { createHypaV3Preset } from 'src/ts/process/memory/hypav3Preset'
  import SettingSections from '../SettingSections.svelte'
  import { settingsPages } from 'src/ts/setting/settingsMap'
  import { embeddingProvider } from 'src/ts/setting/hypaMemorySettingsData'
  import { DBState } from 'src/ts/stores.svelte'
  import { removeTagFromItems, toggleItemTag } from 'src/ts/preset/tags'
  import {
    appendPresetItem,
    clonePresetWithNewId,
    duplicatePresetItem,
    movePresetItem,
    removePresetItem,
  } from 'src/ts/preset/collection'
  import { withPresetUndo } from 'src/ts/preset/undo'
  let { maxMemoryRatio }: { maxMemoryRatio: Promise<number> } = $props()
  let pickerOpen = $state(false)
  let selectedFolder = $state('all')
  let searchQuery = $state('')
  let visibleItemIndexes = $state<number[]>([])
  let emptyMessage = $state('')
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
  const tags = $derived(DBState.db.hypaV3PresetTags ?? [])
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

  function movePreset(fromIndex: number, toIndex: number) {
    const result = movePresetItem(DBState.db.hypaV3Presets, DBState.db.hypaV3PresetId, fromIndex, toIndex)
    if (!result.changed) return
    DBState.db.hypaV3Presets = result.items
    DBState.db.hypaV3PresetId = result.selectedIndex
  }

  function selectPreset(index: number) {
    DBState.db.hypaV3PresetId = index
    pickerOpen = false
  }

  function addPreset() {
    const next = createHypaV3Preset()
    next.tagIds = undefined
    const result = appendPresetItem(DBState.db.hypaV3Presets, next)
    DBState.db.hypaV3Presets = result.items
    selectPreset(result.selectedIndex)
  }

  function duplicatePreset(index: number) {
    const result = duplicatePresetItem(DBState.db.hypaV3Presets, index, source => {
      const next = clonePresetWithNewId(source)
      next.name = `${next.name} ${language.copy}`
      return next
    })
    if (!result.changed) return
    DBState.db.hypaV3Presets = result.items
    DBState.db.hypaV3PresetId = result.selectedIndex
    notifySuccess(language.presetDuplicated)
  }

  async function removePreset(index: number) {
    if (DBState.db.hypaV3Presets.length <= 1) return notifyError(language.hypaV3Settings.presetRequiredError)
    const target = DBState.db.hypaV3Presets[index]
    if (!(await alertConfirm(language.deleteConfirm(target.name)))) return
    const result = removePresetItem(DBState.db.hypaV3Presets, DBState.db.hypaV3PresetId, index)
    if (!result.changed) return
    withPresetUndo(['hypaV3Presets'], () => {
      DBState.db.hypaV3Presets = result.items
      DBState.db.hypaV3PresetId = result.selectedIndex
    })
  }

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

{#if pickerOpen}
  <PresetPickerLayout
    title={`${language.HypaMemory} ${language.presets}`}
    folders={tags}
    itemFolderIds={DBState.db.hypaV3Presets.map(item => item.tagIds)}
    organizationKind="tag"
    organizationUndoKeys={['hypaV3Presets', 'hypaV3PresetTags']}
    itemNames={DBState.db.hypaV3Presets.map(item => item.name)}
    itemDragDataKey="hypaPresetIndex"
    bind:selectedFolder
    bind:searchQuery
    bind:visibleItemIndexes
    bind:emptyMessage
    bind:open={pickerOpen}
    onFoldersChange={next => (DBState.db.hypaV3PresetTags = next)}
    onAssignItem={(index, tagId) => (DBState.db.hypaV3Presets = toggleItemTag(DBState.db.hypaV3Presets, index, tagId))}
    onDeleteFolder={tagId => (DBState.db.hypaV3Presets = removeTagFromItems(DBState.db.hypaV3Presets, tagId))}
    selectedItemIndex={DBState.db.hypaV3PresetId}
    onMoveItem={movePreset}
    onSelectItem={selectPreset}
    onDuplicateItem={duplicatePreset}
    onExportItem={index => exportPreset('hypaV3', index)}
    onDeleteItem={removePreset}
    itemRenameable
  >
    {#snippet itemContent(index, renameController)}
      <InlineEditableName
        controller={renameController}
        bind:value={DBState.db.hypaV3Presets[index].name}
        size="default"
        editorLeadingInset="row"
        placeholder="string"
        onActivate={() => selectPreset(index)}
      />
    {/snippet}
    <PresetPickerActions onCreate={addPreset} onImport={() => importPresets('hypaV3')} />
  </PresetPickerLayout>
{/if}
