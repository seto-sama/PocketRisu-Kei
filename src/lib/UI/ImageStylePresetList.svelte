<script lang="ts">
  import { SquarePenIcon } from '@lucide/svelte'
  import { language } from 'src/lang'
  import { alertConfirm } from 'src/ts/alert.svelte'
  import {
    createImageStylePreset,
    applyImageStylePresetBinding,
    formatImageStylePresetContent,
    IMAGE_STYLE_PRESET_PREFIX,
    listImageStylePresets,
    loadImageStylePresets,
    normalizeImageStylePresetName,
    parseImageStylePresetContent,
    type ImageStylePresetEntry,
  } from 'src/ts/imageGeneration/stylePresets'
  import { DBState } from 'src/ts/stores.svelte'
  import PresetBindingTrigger from './PresetBindingTrigger.svelte'
  import PresetPickerActions from './PresetPickerActions.svelte'
  import PresetPickerLayout from './PresetPickerLayout.svelte'
  import Button from './components/Button.svelte'
  import Dialog from './components/Dialog.svelte'
  import Textarea from './components/Textarea.svelte'
  import Input from './components/Input.svelte'
  import { removePresetTag, togglePresetTag } from 'src/ts/preset/tags'
  import type { ImageGenerationPreset } from 'src/ts/imageGeneration/presets'
  import { exportPreset, importPresets } from 'src/ts/preset/transfer'
  import { movePresetItem, removePresetItem } from 'src/ts/preset/collection'
  import { withPresetUndo } from 'src/ts/preset/undo'
  import IndexedPresetPicker from './IndexedPresetPicker.svelte'
  import { onMount } from 'svelte'

  interface Props {
    compact?: boolean
    open?: boolean
  }
  let { compact = false, open = $bindable(false) }: Props = $props()
  let editorOpen = $state(false)
  let editor = $state({ id: '', name: '', ...parseImageStylePresetContent('') })
  let bindingPickerOpen = $state(false)
  let selectedGroup = $state('all')
  let creationPresetTagId = $state('')
  const rawPresets = $derived(listImageStylePresets(DBState.db))
  const presets = $derived(orderPresets(rawPresets, DBState.db.imageStylePresetOrder))
  const presetTags = $derived(DBState.db.imageStylePresetTags ?? [])
  const selectedItemIndex = $derived(presets.findIndex(item => item.id === DBState.db.imageStylePresetId))
  const selectedPreset = $derived(presets[selectedItemIndex])
  const imageGenerationPresets = $derived(DBState.db.imageGenerationPresets)
  const boundImageGenerationPresetIndex = $derived(
    imageGenerationPresets.findIndex(preset => preset.id === editor.imageGenerationPresetId),
  )
  const boundImageGenerationPreset = $derived(imageGenerationPresets[boundImageGenerationPresetIndex])
  onMount(() => {
    loadImageStylePresets(DBState.db)
  })

  function openPresetPicker() {
    loadImageStylePresets(DBState.db)
    open = true
  }

  function orderPresets(entries: ImageStylePresetEntry[], order: string[]): ImageStylePresetEntry[] {
    const ranks = new Map(order.map((id, index) => [id, index]))
    const rank = (entry: ImageStylePresetEntry) => ranks.get(entry.id) ?? order.length
    return [...entries].sort((a, b) => rank(a) - rank(b))
  }

  function selectPreset(index: number) {
    const preset = presets[index]
    DBState.db.imageStylePresetId = preset?.id ?? ''
    if (preset) applyImageStylePresetBinding(DBState.db, preset.content)
    open = false
  }

  function openEditor(preset?: ImageStylePresetEntry) {
    editor = {
      id: preset?.id ?? '',
      name: preset?.name ?? '',
      ...parseImageStylePresetContent(preset?.content ?? ''),
    }
    creationPresetTagId = presetTags.some(tag => tag.id === selectedGroup) ? selectedGroup : ''
    editorOpen = true
  }

  function saveEditor() {
    const name = editor.name.trim()
    if (!name) return
    if (!editor.id) {
      const created = createImageStylePreset(DBState.db, name, editor.positive, editor.negative, {
        imageGenerationPresetId: editor.imageGenerationPresetId || undefined,
      })
      if (creationPresetTagId) {
        DBState.db.imageStylePresetTagBindings = {
          ...DBState.db.imageStylePresetTagBindings,
          [created.id]: [creationPresetTagId],
        }
      }
      DBState.db.imageStylePresetOrder = [
        ...DBState.db.imageStylePresetOrder.filter(id => id !== created.id),
        created.id,
      ]
      DBState.db.modules = [...DBState.db.modules]
      DBState.db.imageStylePresetId = created.id
      open = false
    } else {
      const preset = presets.find(item => item.id === editor.id)
      const module = preset && DBState.db.modules.find(item => item.id === preset.moduleId)
      const lorebook = module?.lorebook?.[preset?.lorebookIndex ?? -1]
      if (!preset || !module || !lorebook) return
      const normalizedName = normalizeImageStylePresetName(name)
      lorebook.comment = `${IMAGE_STYLE_PRESET_PREFIX}${normalizedName}`
      lorebook.content = formatImageStylePresetContent(
        editor.positive,
        editor.negative,
        editor.imageGenerationPresetId,
        editor.preamble,
      )
      DBState.db.modules = [...DBState.db.modules]
      DBState.db.imageStylePresetId = preset.id
    }
    editorOpen = false
  }

  async function deletePreset(preset: ImageStylePresetEntry) {
    if (!(await alertConfirm(language.imageStylePresetDeleteConfirm))) return
    const module = DBState.db.modules.find(item => item.id === preset.moduleId)
    if (!module?.lorebook?.[preset.lorebookIndex]) return
    const result = removePresetItem(module.lorebook, -1, preset.lorebookIndex, 0)
    if (!result.changed) return
    const nextSelectedId = presets.filter(item => item.id !== preset.id).at(-1)?.id ?? ''
    withPresetUndo(['modules', 'imageStylePresetTagBindings', 'imageStylePresetOrder'], () => {
      module.lorebook = result.items
      DBState.db.modules = [...DBState.db.modules]
      const nextBindings = { ...DBState.db.imageStylePresetTagBindings }
      delete nextBindings[preset.id]
      DBState.db.imageStylePresetTagBindings = nextBindings
      DBState.db.imageStylePresetOrder = DBState.db.imageStylePresetOrder.filter(id => id !== preset.id)
      DBState.db.imageStylePresetId = nextSelectedId
    })
  }

  function bindImageGenerationPreset(preset: ImageGenerationPreset | undefined) {
    editor.imageGenerationPresetId = preset?.id ?? ''
  }

  function unbindDeletedImageGenerationPreset(removed: ImageGenerationPreset) {
    if (editor.imageGenerationPresetId === removed.id) editor.imageGenerationPresetId = ''
  }

  function movePreset(sourceIndex: number, targetIndex: number) {
    const result = movePresetItem(
      presets.map(item => item.id),
      -1,
      sourceIndex,
      targetIndex,
    )
    if (result.changed) DBState.db.imageStylePresetOrder = result.items
  }

  function togglePresetGroup(index: number, tagId: string | undefined) {
    const preset = presets[index]
    if (!preset) return
    const next = { ...DBState.db.imageStylePresetTagBindings }
    const tagIds = togglePresetTag(next[preset.id], tagId)
    if (tagIds) next[preset.id] = tagIds
    else delete next[preset.id]
    DBState.db.imageStylePresetTagBindings = next
  }

  function deletePresetTag(tagId: string) {
    DBState.db.imageStylePresetTagBindings = Object.fromEntries(
      Object.entries(DBState.db.imageStylePresetTagBindings).flatMap(([presetId, tagIds]) => {
        const next = removePresetTag(tagIds, tagId)
        return next ? [[presetId, next]] : []
      }),
    )
  }
</script>

{#if open}
  <PresetPickerLayout
    title={language.imageStylePreset}
    folders={presetTags}
    itemFolderIds={presets.map(item => DBState.db.imageStylePresetTagBindings?.[item.id])}
    organizationKind="tag"
    organizationUndoKeys={['imageStylePresetTagBindings', 'imageStylePresetTags']}
    itemNames={presets.map(item => item.name)}
    itemSearchTexts={presets.map(item => `${item.name}\n${item.moduleName}`)}
    itemDragDataKey="imageStylePresetIndex"
    bind:selectedFolder={selectedGroup}
    bind:open
    onFoldersChange={folders => (DBState.db.imageStylePresetTags = folders)}
    onAssignItem={togglePresetGroup}
    onDeleteFolder={deletePresetTag}
    onMoveItem={movePreset}
    onDeleteItem={index => {
      void deletePreset(presets[index])
    }}
    onExportItem={index =>
      exportPreset(
        'imageStyle',
        rawPresets.findIndex(item => item.id === presets[index]?.id),
      )}
    {selectedItemIndex}
    onSelectItem={selectPreset}
    itemActions={index => [{ label: language.edit, icon: SquarePenIcon, onSelect: () => openEditor(presets[index]) }]}
    onSelectNone={() => selectPreset(-1)}
    noneSelected={!DBState.db.imageStylePresetId}
    noneLabel={language.imageStylePresetNone}
  >
    {#snippet itemContent(index)}
      {const item = $derived(presets[index])}
      <span class="grow min-w-0 truncate">
        <span>{item.name}</span>
        {#if item.moduleName}<span class="text-subtext"> / {item.moduleName}</span>{/if}
      </span>
    {/snippet}
    <PresetPickerActions onCreate={() => openEditor()} onImport={() => importPresets('imageStyle')} />
  </PresetPickerLayout>
{/if}

<PresetBindingTrigger
  {compact}
  label={language.imageStylePreset}
  activeName={selectedPreset?.name ?? language.imageStylePresetNone}
  onOpen={openPresetPicker}
  onEdit={selectedPreset ? () => openEditor(selectedPreset) : undefined}
  state={selectedPreset ? 'selected' : 'empty'}
/>

<Dialog bind:open={editorOpen} size="default" closable>
  {#snippet title()}{editor.id
      ? `${language.imageStylePreset} ${language.edit}`
      : language.imageStylePresetNew}{/snippet}
  <div class="flex flex-col gap-3">
    <div class="flex flex-col gap-2">
      <label class="flex min-h-8 items-center justify-between gap-3 text-sm text-maintext">
        <span>{language.imageStylePresetName}</span>
        <Input bind:value={editor.name} commitMode="input" className="w-(--risu-control-width) text-sm" size="sm" />
      </label>
      <label class="flex min-h-8 items-center justify-between gap-3 text-sm text-maintext">
        <span>{language.imageStylePresetGenerationBinding}</span>
        <PresetBindingTrigger
          compact
          label={language.imageStylePresetGenerationBinding}
          activeName={boundImageGenerationPreset?.name ??
            (editor.imageGenerationPresetId ? language.modelPresetDeleted : language.imageStylePresetBindingNone)}
          state={boundImageGenerationPreset ? 'selected' : editor.imageGenerationPresetId ? 'warning' : 'empty'}
          onOpen={() => {
            bindingPickerOpen = true
          }}
        />
      </label>
    </div>
    <label class="flex flex-col gap-1 text-sm text-maintext">
      <span>{language.imageStylePresetPositive}</span>
      <Textarea bind:value={editor.positive} commitMode="input" fullwidth imageTags />
    </label>
    <label class="flex flex-col gap-1 text-sm text-maintext">
      <span>{language.imageStylePresetNegative}</span>
      <Textarea bind:value={editor.negative} commitMode="input" fullwidth imageTags />
    </label>
  </div>
  {#snippet footer()}
    <Button
      variant="outline"
      onclick={() => {
        editorOpen = false
      }}
    >
      {language.cancel}
    </Button>
    <Button variant="primary" disabled={!editor.name.trim()} onclick={saveEditor}>{language.confirm}</Button>
  {/snippet}
</Dialog>

<IndexedPresetPicker
  kind="imageGeneration"
  bind:open={bindingPickerOpen}
  title={language.imageStylePresetGenerationBinding}
  selectedIndex={boundImageGenerationPresetIndex}
  onSelect={index => bindImageGenerationPreset(imageGenerationPresets[index])}
  onAdded={bindImageGenerationPreset}
  onDeleted={unbindDeletedImageGenerationPreset}
  onSelectNone={() => {
    bindImageGenerationPreset(undefined)
    bindingPickerOpen = false
  }}
  noneSelected={!editor.imageGenerationPresetId}
  noneLabel={language.imageStylePresetBindingNone}
/>
