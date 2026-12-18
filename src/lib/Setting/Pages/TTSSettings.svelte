<script lang="ts">
  import { untrack } from 'svelte'
  import { language } from 'src/lang'
  import { DBState } from 'src/ts/stores.svelte'
  import { listApiKeys } from 'src/ts/preset/apiKeyPool'
  import { getElevenTTSVoices, getVOICEVOXVoices, getWebSpeechTTSVoices } from 'src/ts/process/tts'
  import { alertConfirm, notifyError, notifySuccess } from 'src/ts/alert.svelte'
  import {
    appendTTSPreset,
    createTTSPreset,
    duplicateTTSPreset,
    moveTTSPreset,
    removeTTSPreset,
  } from 'src/ts/tts/presets'
  import ApiKeyModeControl, { getInitialApiKeyInputMode, type ApiKeyInputMode } from '../ApiKeyModeControl.svelte'
  import SettingSections from '../SettingSections.svelte'
  import { settingsPages } from 'src/ts/setting/settingsMap'
  import { ttsApiKey } from 'src/ts/setting/ttsSettingsData'
  import Select from '../../UI/components/Select.svelte'
  import SelectOption from '../../UI/components/SelectOption.svelte'
  import PresetHeader from '../../UI/components/PresetHeader.svelte'
  import PresetPickerLayout from '../../UI/PresetPickerLayout.svelte'
  import PresetPickerActions from '../../UI/PresetPickerActions.svelte'
  import InlineEditableName from '../../UI/components/InlineEditableName.svelte'
  import { withPresetUndo } from 'src/ts/preset/undo'
  let presetPickerOpen = $state(false)
  let visiblePresetIndexes = $state<number[]>([])
  let elevenLabsKeyMode = $state<ApiKeyInputMode>('direct')
  let fishAudioKeyMode = $state<ApiKeyInputMode>('direct')
  const ttsPresets = $derived(DBState.db.ttsPresets ?? [])
  const ttsPreset = $derived(ttsPresets[DBState.db.ttsPresetId])
  const settings = $derived(ttsPreset.settings)
  const allKeys = $derived.by(() => {
    void DBState.db.apiKeyPool
    return listApiKeys()
  })
  const elevenLabsKeyRef = $derived(validKeyRef('elevenlabs'))
  const fishAudioKeyRef = $derived(validKeyRef('fishspeech'))
  const elevenLabsApiKey = $derived(ttsApiKey(settings, 'elevenlabs'))
  const fishAudioApiKey = $derived(ttsApiKey(settings, 'fishspeech'))
  const voicevoxStyles = $derived(parseVoicevoxStyles(settings.voicevox.speaker))
  let gptSoVitsTextSplitOptions = $derived([
    ['cut0', `Cut 0 (${language.ttsSplitNone})`],
    ['cut1', `Cut 1 (${language.ttsSplitFourSentences})`],
    ['cut2', `Cut 2 (${language.ttsSplitFiftyCharacters})`],
    ['cut3', `Cut 3 (${language.ttsSplitChinesePeriods})`],
    ['cut4', `Cut 4 (${language.ttsSplitEnglishPeriods})`],
    ['cut5', `Cut 5 (${language.ttsSplitPunctuation})`],
  ] as const)

  function validKeyRef(provider: 'elevenlabs' | 'fishspeech') {
    const ref = settings.apiKeyRefs[provider] ?? ''
    return allKeys.some(key => key.id === ref) ? ref : ''
  }

  function parseVoicevoxStyles(value: string) {
    try {
      const styles = JSON.parse(value || '[]')
      return Array.isArray(styles)
        ? styles
            .filter(style => typeof style?.name === 'string' && Number.isFinite(Number(style?.id)))
            .map(style => ({ name: style.name as string, id: String(style.id) }))
        : []
    } catch {
      return []
    }
  }

  function selectTTSKey(provider: 'elevenlabs' | 'fishspeech', value: string) {
    settings.apiKeyRefs = { ...settings.apiKeyRefs, [provider]: value || undefined }
  }

  // Re-init only on preset switch; tracking the key refs would undo the mode toggle.
  $effect(() => {
    void ttsPreset.id
    untrack(() => {
      elevenLabsKeyMode = getInitialApiKeyInputMode(elevenLabsKeyRef, settings.elevenLabsKey)
      fishAudioKeyMode = getInitialApiKeyInputMode(fishAudioKeyRef, settings.fishAudioKey)
    })
  })

  function selectTTSPreset(index: number) {
    if (!ttsPresets[index]) return
    DBState.db.ttsPresetId = index
    presetPickerOpen = false
  }

  function addTTSPreset() {
    selectTTSPreset(appendTTSPreset(DBState.db, createTTSPreset(language.ttsPresetNew, settings)))
  }

  function duplicatePreset(index: number) {
    if (duplicateTTSPreset(DBState.db, index, language.copy)) notifySuccess(language.presetDuplicated)
  }

  async function deletePreset(index: number) {
    if (ttsPresets.length <= 1) return notifyError(language.errors.onlyOnePreset)
    const preset = ttsPresets[index]
    if (!preset || !(await alertConfirm(language.deleteConfirm(preset.name)))) return
    withPresetUndo(['ttsPresets'], () => removeTTSPreset(DBState.db, index))
  }

  async function loadFishAudioModels(apiKey: string) {
    if (!apiKey) return []
    const response = await fetch('https://api.fish.audio/model?self=true&page_size=100', {
      headers: { Authorization: `Bearer ${apiKey}` },
    })
    if (!response.ok) throw new Error(language.ttsRequestFailed(language.ttsFishModelsTarget, response.status))
    const data = await response.json()
    if (!Array.isArray(data.items)) throw new Error(language.ttsInvalidResponse(language.ttsFishModelsTarget))
    return data.items.map(item => ({
      _id: item._id || '',
      title: item.title || '',
      description: item.description || '',
    }))
  }
</script>

<SettingSections tab={settingsPages.otherBots.tabs[1]}>
  {#snippet control(id)}
    {#if id === 'tts.preset'}
      <PresetHeader
        compact
        label={language.ttsPreset}
        activeName={ttsPreset.name}
        onManage={() => (presetPickerOpen = true)}
      />
    {:else if id === 'tts.fishKey'}
      <ApiKeyModeControl
        bind:mode={fishAudioKeyMode}
        entries={allKeys}
        selectedId={fishAudioKeyRef}
        bind:directValue={settings.fishAudioKey}
        onSelect={id => selectTTSKey('fishspeech', id)}
        showProvider
      />
    {:else if id === 'tts.fishModel'}
      <Select className="w-(--risu-control-width) text-sm" size="sm" bind:value={settings.fishAudio.model._id}>
        {#await loadFishAudioModels(fishAudioApiKey)}<SelectOption value="">
            {language.loading}
          </SelectOption>
        {:then models}<SelectOption value="">
            {language.ttsNotSelected}
          </SelectOption>{#each models as model}<SelectOption value={model._id}>
              {model.title}
            </SelectOption>{/each}
        {:catch}<SelectOption value="">
            {language.ttsFishModelsLoadError}
          </SelectOption>{/await}
      </Select>
    {:else if id === 'tts.elevenLabsKey'}
      <ApiKeyModeControl
        bind:mode={elevenLabsKeyMode}
        entries={allKeys}
        selectedId={elevenLabsKeyRef}
        bind:directValue={settings.elevenLabsKey}
        onSelect={id => selectTTSKey('elevenlabs', id)}
        showProvider
      />
    {:else if id === 'tts.elevenLabsVoice'}
      <Select className="w-(--risu-control-width) text-sm" size="sm" bind:value={settings.voice}>
        {#await getElevenTTSVoices(elevenLabsApiKey)}<SelectOption value="">
            {language.loading}
          </SelectOption>{:then voices}<SelectOption value="">
            {language.ttsVoiceUnset}
          </SelectOption>{#each voices as voice}<SelectOption value={voice.voice_id}>
              {voice.name}
            </SelectOption>{/each}{:catch}<SelectOption value="">
            {language.ttsElevenLabsVoicesLoadError}
          </SelectOption>{/await}
      </Select>
    {:else if id === 'tts.voicevoxSpeaker'}
      <Select className="w-(--risu-control-width) text-sm" size="sm" bind:value={settings.voicevox.speaker}>
        {#await getVOICEVOXVoices(settings.voicevoxUrl) then voices}{#each voices as voice}<SelectOption
              value={voice.list}
            >
              {voice.name}
            </SelectOption>{/each}{:catch}<SelectOption value="">
            {language.ttsVoicevoxLoadError}
          </SelectOption>{/await}
      </Select>
    {:else if id === 'tts.voicevoxStyle'}
      <Select className="w-(--risu-control-width) text-sm" size="sm" bind:value={settings.voice}>
        <SelectOption value="">
          {language.ttsNotSelected}
        </SelectOption>{#each voicevoxStyles as style}<SelectOption value={style.id}>
            {style.name}
          </SelectOption>{/each}
      </Select>
    {:else if id === 'tts.textSplitMethod'}
      <Select className="w-(--risu-control-width) text-sm" size="sm" bind:value={settings.gptSoVits.textSplitMethod}>
        {#each gptSoVitsTextSplitOptions as [value, label] (value)}<SelectOption {value}>
            {label}
          </SelectOption>{/each}
      </Select>
    {:else if id === 'tts.webSpeechVoice'}
      <Select className="w-(--risu-control-width) text-sm" size="sm" bind:value={settings.voice}>
        <SelectOption value="">
          {language.ttsVoiceAuto}
        </SelectOption>{#each getWebSpeechTTSVoices() as voice}<SelectOption value={voice}>
            {voice}
          </SelectOption>{/each}
      </Select>
    {/if}
  {/snippet}
</SettingSections>

{#if presetPickerOpen}
  <PresetPickerLayout
    title={language.ttsPreset}
    folders={[]}
    itemFolderIds={ttsPresets.map(() => undefined)}
    itemNames={ttsPresets.map(preset => preset.name)}
    itemDragDataKey="ttsPresetIndex"
    showCreateFolder={false}
    showUncategorized={false}
    bind:visibleItemIndexes={visiblePresetIndexes}
    bind:open={presetPickerOpen}
    onFoldersChange={() => {}}
    onAssignItem={() => {}}
    onDeleteFolder={() => {}}
    selectedItemIndex={DBState.db.ttsPresetId}
    onMoveItem={(fromIndex, toIndex) => moveTTSPreset(DBState.db, fromIndex, toIndex)}
    onSelectItem={selectTTSPreset}
    onDuplicateItem={duplicatePreset}
    onDeleteItem={deletePreset}
    itemRenameable
  >
    {#snippet itemContent(index, renameController)}
      <InlineEditableName
        controller={renameController}
        bind:value={DBState.db.ttsPresets[index].name}
        size="default"
        editorLeadingInset="row"
        placeholder={language.ttsPresetNew}
        onActivate={() => selectTTSPreset(index)}
      />
    {/snippet}
    <PresetPickerActions onCreate={addTTSPreset} />
  </PresetPickerLayout>
{/if}
