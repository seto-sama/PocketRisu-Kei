<script lang="ts" module>
  import { language } from 'src/lang'
  import { alertConfirm, notifyError, notifySuccess } from 'src/ts/alert.svelte'
  import { createImageGenerationPreset, getCurrentImageGenerationPreset } from 'src/ts/imageGeneration/presets'
  import { appendPresetItem, movePresetItem, removePresetItem } from 'src/ts/preset/collection'
  import {
    commitIndexedPresets,
    duplicateIndexedPreset,
    presetSelectionKeys,
    selectIndexedPreset,
    type IndexedPreset,
  } from 'src/ts/preset/indexedPresets'
  import { exportPreset, importPresets } from 'src/ts/preset/transfer'
  import { withPresetUndo } from 'src/ts/preset/undo'
  import { createHypaV3Preset } from 'src/ts/process/memory/hypav3Preset'
  import { DBState } from 'src/ts/stores.svelte'
  import { createTranslatorPreset } from 'src/ts/translator/presets'
  import { createTTSPreset, getActiveTTSPreset } from 'src/ts/tts/presets'
  import InlineEditableName from './components/InlineEditableName.svelte'
  import PresetPickerActions from './PresetPickerActions.svelte'
  import PresetPickerLayout, { type PresetItemAction } from './PresetPickerLayout.svelte'

  const families = {
    translator: {
      list: 'translatorPresets',
      title: () => `${language.translate} ${language.presets}`,
      placeholder: () => language.promptPresetNewName,
      create: () => createTranslatorPreset(),
    },
    hypaV3: {
      list: 'hypaV3Presets',
      title: () => `${language.HypaMemory} ${language.presets}`,
      placeholder: () => language.promptPresetNewName,
      create: () => createHypaV3Preset(),
    },
    imageGeneration: {
      list: 'imageGenerationPresets',
      title: () => language.imageGenerationPreset,
      placeholder: () => language.imageGenerationPresetNew,
      create: () =>
        createImageGenerationPreset(
          language.imageGenerationPresetNew,
          getCurrentImageGenerationPreset(DBState.db).settings,
        ),
    },
    tts: {
      list: 'ttsPresets',
      title: () => language.ttsPreset,
      placeholder: () => language.ttsPresetNew,
      create: () => createTTSPreset(language.ttsPresetNew, getActiveTTSPreset(DBState.db).settings),
    },
  } as const
</script>

<script lang="ts" generics="Kind extends keyof typeof families">
  type Preset = IndexedPreset<(typeof families)[Kind]['list']>

  interface Props {
    kind: Kind
    open?: boolean
    title?: string
    selectedIndex?: number
    onSelect?: (index: number) => void
    // Duplicates and imports keep the picker open, so the owner re-points its selection here.
    onAdded?: (preset: Preset) => void
    onDeleted?: (preset: Preset) => void
    configure?: () => void
    noneLabel?: string
    noneSelected?: boolean
    onSelectNone?: () => void
    itemActions?: (index: number) => PresetItemAction[]
  }
  let {
    kind,
    open = $bindable(false),
    title,
    selectedIndex,
    onSelect,
    onAdded,
    onDeleted,
    configure,
    noneLabel,
    noneSelected,
    onSelectNone,
    itemActions,
  }: Props = $props()
  let selectedFolder = $state('all')
  const family = $derived(families[kind])
  const list = $derived(family.list)
  const presets = $derived(DBState.db[list] as Preset[])
  const activeIndex = $derived(DBState.db[presetSelectionKeys[list]])
  const transferKind = $derived(kind === 'tts' ? undefined : (kind as Exclude<Kind, 'tts'>))

  function select(index: number) {
    if (!presets[index]) return
    if (onSelect) onSelect(index)
    else selectIndexedPreset(DBState.db, list, index)
    open = false
  }

  function create() {
    commitIndexedPresets(DBState.db, list, appendPresetItem(presets, family.create() as Preset))
    onSelect?.(activeIndex)
    open = false
  }

  function duplicate(index: number) {
    const preset = duplicateIndexedPreset(DBState.db, list, index, language.copy) as Preset | undefined
    if (!preset) return
    notifySuccess(language.presetDuplicated)
    onAdded?.(preset)
  }

  async function importPreset() {
    const preset = await importPresets(transferKind!)
    if (preset) onAdded?.(preset as Preset)
  }

  async function remove(index: number) {
    if (presets.length <= 1) return notifyError(language.errors.onlyOnePreset)
    const target = presets[index]
    if (!target || !(await alertConfirm(language.deleteConfirm(target.name)))) return
    const result = removePresetItem(presets, activeIndex, target.id)
    if (withPresetUndo([list], () => commitIndexedPresets(DBState.db, list, result))) onDeleted?.(target)
  }
</script>

{#if open}
  <PresetPickerLayout
    title={title ?? family.title()}
    collection={list === 'ttsPresets' ? undefined : list}
    itemNames={presets.map(preset => preset.name)}
    showCreateFolder={!!transferKind}
    showUncategorized={!!transferKind}
    itemDragDataKey="{kind}PresetIndex"
    bind:selectedFolder
    bind:open
    {configure}
    onMoveItem={(from, to) => commitIndexedPresets(DBState.db, list, movePresetItem(presets, activeIndex, from, to))}
    onDuplicateItem={duplicate}
    onDeleteItem={remove}
    onExportItem={transferKind && (index => exportPreset(transferKind, index))}
    selectedItemIndex={selectedIndex ?? activeIndex}
    onSelectItem={select}
    {onSelectNone}
    {noneSelected}
    {noneLabel}
    itemRenameable
    {itemActions}
  >
    {#snippet itemContent(index, renameController)}
      <InlineEditableName
        controller={renameController}
        bind:value={DBState.db[list][index].name}
        size="default"
        editorLeadingInset="row"
        placeholder={family.placeholder()}
        onActivate={() => select(index)}
      />
    {/snippet}
    <PresetPickerActions onCreate={create} onImport={transferKind && importPreset} />
  </PresetPickerLayout>
{/if}
