<script lang="ts">
    import { language } from 'src/lang'
    import { alertConfirm, notifyError, notifySuccess } from 'src/ts/alert.svelte'
    import {
        appendImageGenerationPreset,
        createImageGenerationPreset,
        duplicateImageGenerationPreset,
        moveImageGenerationPreset,
        removeImageGenerationPreset,
        type ImageGenerationPreset,
    } from 'src/ts/imageGeneration/presets'
    import { removeTagFromItems, toggleItemTag } from 'src/ts/preset/tags'
    import { exportPreset, importPresets } from 'src/ts/preset/transfer'
    import { withPresetUndo } from 'src/ts/preset/undo'
    import { DBState } from 'src/ts/stores.svelte'
    import InlineEditableName from './components/InlineEditableName.svelte'
    import PresetPickerActions from './PresetPickerActions.svelte'
    import PresetPickerLayout, { type PresetItemAction } from './PresetPickerLayout.svelte'

    interface Props {
        open?: boolean
        title?: string
        selectedIndex?: number
        onSelect?: (index: number) => void
        // Duplicates and imports keep the picker open, so the owner re-points its selection here.
        onAdded?: (preset: ImageGenerationPreset) => void
        onDeleted?: (preset: ImageGenerationPreset) => void
        configure?: () => void
        noneLabel?: string
        noneSelected?: boolean
        onSelectNone?: () => void
        itemActions?: (index: number) => PresetItemAction[]
    }

    let {
        open = $bindable(false),
        title = language.imageGenerationPreset,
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
    const presets = $derived(DBState.db.imageGenerationPresets ?? [])

    function select(index: number) {
        if (!presets[index]) return
        if (onSelect) onSelect(index)
        else DBState.db.imageGenerationPresetId = index
        open = false
    }

    function create() {
        const base = presets[DBState.db.imageGenerationPresetId] ?? presets[0]
        if (!base) return
        select(
            appendImageGenerationPreset(
                DBState.db,
                createImageGenerationPreset(language.imageGenerationPresetNew, base.settings),
            ),
        )
    }

    function duplicate(index: number) {
        const preset = duplicateImageGenerationPreset(DBState.db, index, language.copy)
        if (!preset) return
        notifySuccess(language.presetDuplicated)
        onAdded?.(preset)
    }

    async function importPreset() {
        const preset = await importPresets('imageGeneration')
        if (preset) onAdded?.(preset)
    }

    async function remove(index: number) {
        if (presets.length <= 1) {
            notifyError(language.errors.onlyOnePreset)
            return
        }
        const target = presets[index]
        if (!target || !(await alertConfirm(language.deleteConfirm(target.name)))) return
        const removed = withPresetUndo(['imageGenerationPresets'], () => removeImageGenerationPreset(DBState.db, index))
        if (removed) onDeleted?.(target)
    }
</script>

{#if open}
    <PresetPickerLayout
        {title}
        folders={DBState.db.imageGenerationPresetTags ?? []}
        itemFolderIds={presets.map(preset => preset.tagIds)}
        organizationKind="tag"
        organizationUndoKeys={['imageGenerationPresets', 'imageGenerationPresetTags']}
        itemNames={presets.map(preset => preset.name)}
        itemDragDataKey="imageGenerationPresetIndex"
        bind:selectedFolder
        bind:open
        {configure}
        onFoldersChange={tags => {
            DBState.db.imageGenerationPresetTags = tags
        }}
        onAssignItem={(index, tagId) => {
            DBState.db.imageGenerationPresets = toggleItemTag(presets, index, tagId)
        }}
        onDeleteFolder={tagId => {
            DBState.db.imageGenerationPresets = removeTagFromItems(presets, tagId)
        }}
        onMoveItem={(fromIndex, toIndex) => {
            moveImageGenerationPreset(DBState.db, fromIndex, toIndex)
        }}
        onDuplicateItem={duplicate}
        onDeleteItem={remove}
        onExportItem={index => exportPreset('imageGeneration', index)}
        selectedItemIndex={selectedIndex ?? DBState.db.imageGenerationPresetId}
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
                bind:value={DBState.db.imageGenerationPresets[index].name}
                size="default"
                editorLeadingInset="row"
                placeholder={language.imageGenerationPresetNew}
                onActivate={() => select(index)}
            />
        {/snippet}
        <PresetPickerActions onCreate={create} onImport={importPreset} />
    </PresetPickerLayout>
{/if}
